import { z } from "zod";

import type { ReturnCondition } from "@/generated/prisma/client";
import type { AuditInput } from "@/lib/audit";
import { db } from "@/lib/db";
import { syncOnLoan } from "@/lib/quantities";
import { ServiceError, notFoundOrOutOfScope } from "@/lib/errors";
import { requireCapability, requireSubjectInScope } from "@/lib/service";
import { auditedTransaction, lockItems } from "@/lib/tx";

/**
 * Taking things back.
 *
 * Four rules, each of which cost something to learn:
 *
 *   1. THE CAP IS PER PERSON AND ITEM — `stillOwed`, never the item total. In
 *      v1 the client capped correctly and the server checked the item-wide
 *      total, so somebody could hand back more than they ever had.
 *   2. A RETURN RECORDS WHICH CHECK-OUT IT REPAYS. `ReturnAllocation` rows are
 *      written at the moment of return, FIFO by earliest expected return date,
 *      and never re-inferred at read time.
 *   3. FIFO ALLOCATES THE SETTLED AMOUNT TO THE EARLIEST DATE, so the remainder
 *      sits on later ones. Backwards, and people stay flagged overdue after
 *      handing everything back.
 *   4. REVERSAL SETS `reversedAt`. It never deletes: a deleted row cannot be
 *      audited, and the allocation is the evidence of what settled what.
 *
 * COLLECTION IS NOT UNDONE BY A RETURN. The box genuinely went out; bringing
 * the contents back restores the stock, not the allocation. Un-collecting here
 * would offer a lead their group's props a second time.
 */

const OPEN_STATUSES = ["AWAITING_HANDOVER", "COMPLETED"] as const;

export const returnLineSchema = z.object({
  itemId: z.string().min(1),
  qtyGood: z.coerce.number().int().min(0).default(0),
  qtyDamaged: z.coerce.number().int().min(0).default(0),
  qtyLost: z.coerce.number().int().min(0).default(0),
  note: z.string().trim().max(500).optional(),
});

export const submitReturnSchema = z.object({
  /** Minted when the form OPENS, so a retry reuses it. */
  requestId: z.uuid(),
  /** Whose loan is being settled. */
  personId: z.string().min(1),
  /** Who physically handed the items in, when that is somebody else. */
  returnedByPersonId: z.string().min(1).nullable().optional(),
  lines: z.array(returnLineSchema).min(1, "Nothing selected"),
});

export type SubmitReturnInput = z.infer<typeof submitReturnSchema>;

export interface ShelvingLine {
  itemId: string;
  code: string;
  name: string;
  qty: number;
  condition: ReturnCondition;
  boxId: string | null;
  boxLabel: string | null;
  bags: string[];
}

/** A box going back, or the loose group. Mirrors the fetch list's stops. */
export interface ShelvingGroup {
  boxId: string | null;
  boxLabel: string | null;
  lines: ShelvingLine[];
}

export interface ShelvingList {
  returnId: string;
  createdAt: Date;
  status: "AWAITING_DROPOFF" | "COMPLETED" | "CANCELLED";
  personSid: string;
  personName: string;
  returnedByName: string | null;
  groups: ShelvingGroup[];
  totalUnits: number;
}

interface OpenLine {
  id: string;
  qty: number;
  verifiedReturnedQty: number;
  pendingReturnedQty: number;
}

/**
 * Allocates `qty` across a person's open check-out lines for one item, FIFO.
 *
 * The caller supplies lines ALREADY ordered by earliest expected return date.
 * Mutates the running totals in `remaining` so several conditions of the same
 * item allocate against one shared pool rather than each seeing a full tank.
 */
function allocateFifo(
  lines: OpenLine[],
  remaining: Map<string, number>,
  qty: number,
): Array<{ checkoutLineId: string; qty: number }> {
  const allocations: Array<{ checkoutLineId: string; qty: number }> = [];
  let left = qty;

  for (const line of lines) {
    if (left <= 0) break;
    const available = remaining.get(line.id) ?? 0;
    if (available <= 0) continue;

    const take = Math.min(available, left);
    allocations.push({ checkoutLineId: line.id, qty: take });
    remaining.set(line.id, available - take);
    left -= take;
  }

  if (left > 0) {
    // Unreachable: the cap is checked before allocating.
    throw new ServiceError("EXCEEDS_OUTSTANDING", "That is more than this person still has out.");
  }

  return allocations;
}

export async function submitReturn(
  input: SubmitReturnInput,
): Promise<{ returnId: string; alreadyExisted: boolean }> {
  const actor = await requireCapability("desk.checkin");
  const data = submitReturnSchema.parse(input);

  const existing = await db.returnTransaction.findUnique({
    where: { requestId: data.requestId },
    select: { id: true },
  });
  if (existing) return { returnId: existing.id, alreadyExisted: true };

  // Merged per ITEM. The desk works box by box, but allocation is item-level
  // and FIFO by due date — splitting it by box would mean a second ordering
  // rule competing with the one that has a production bug behind it.
  const merged = new Map<string, { good: number; damaged: number; lost: number; note?: string }>();
  for (const line of data.lines) {
    const current = merged.get(line.itemId) ?? { good: 0, damaged: 0, lost: 0 };
    merged.set(line.itemId, {
      good: current.good + line.qtyGood,
      damaged: current.damaged + line.qtyDamaged,
      lost: current.lost + line.qtyLost,
      note: line.note || current.note,
    });
  }

  for (const [, line] of merged) {
    if (line.good + line.damaged + line.lost <= 0) {
      throw new ServiceError("VALIDATION_FAILED", "Every selected item needs a quantity.");
    }
  }

  return auditedTransaction(actor, async (tx) => {
    const person = await tx.person.findUnique({
      where: { id: data.personId },
      select: { id: true, sid: true, gender: true },
    });
    if (!person) throw notFoundOrOutOfScope();
    // Scoping follows the LOAN OWNER, not whoever is standing at the desk.
    requireSubjectInScope(actor, person.gender);

    let returnedBy: { id: string; sid: string } | null = null;

    /**
     * Nobody returns on their own behalf. If the two are the same person this
     * is an ordinary return, so it is normalised to null rather than rejected —
     * the intent is unambiguous and refusing it would be pedantry. Recording it
     * would be worse: an on-behalf entry saying somebody acted for themselves
     * is noise in the one log that has to stay trustworthy.
     */
    if (data.returnedByPersonId && data.returnedByPersonId !== person.id) {
      const found = await tx.person.findUnique({
        where: { id: data.returnedByPersonId },
        select: { id: true, sid: true, gender: true },
      });
      if (!found) throw notFoundOrOutOfScope();
      requireSubjectInScope(actor, found.gender);
      returnedBy = found;
    }

    const itemIds = [...merged.keys()];
    await lockItems(tx, itemIds);

    const items = await tx.item.findMany({
      where: { id: { in: itemIds } },
      select: { id: true, code: true, name: true },
    });
    const itemsById = new Map(items.map((item) => [item.id, item]));

    const transaction = await tx.returnTransaction.create({
      data: {
        requestId: data.requestId,
        personId: person.id,
        returnedByPersonId: returnedBy?.id ?? null,
        performedByUserId: actor.id,
        status: "AWAITING_DROPOFF",
      },
      select: { id: true },
    });

    let settledTotal = 0;
    const summaryParts: string[] = [];

    for (const [itemId, quantities] of merged) {
      const item = itemsById.get(itemId);
      if (!item) throw new ServiceError("NOT_FOUND", "One of those items no longer exists.");

      const settled = quantities.good + quantities.damaged + quantities.lost;

      // FIFO order: earliest deadline first, then oldest line.
      const openLines = await tx.checkoutLine.findMany({
        where: {
          personId: person.id,
          itemId,
          transaction: { status: { in: [...OPEN_STATUSES] } },
        },
        select: { id: true, qty: true, verifiedReturnedQty: true, pendingReturnedQty: true },
        orderBy: [{ expectedReturnDate: "asc" }, { createdAt: "asc" }],
      });

      const remaining = new Map(
        openLines.map((line) => [
          line.id,
          line.qty - line.verifiedReturnedQty - line.pendingReturnedQty,
        ]),
      );
      const stillOwed = [...remaining.values()].reduce((sum, value) => sum + value, 0);

      // THE CAP: per person and item, never the item total.
      if (settled > stillOwed) {
        throw new ServiceError(
          "EXCEEDS_OUTSTANDING",
          `${item.code} ${item.name}: they still owe ${stillOwed}, but ${settled} was entered.`,
        );
      }

      const conditions: Array<{ condition: ReturnCondition; qty: number }> = [
        { condition: "GOOD", qty: quantities.good },
        { condition: "DAMAGED", qty: quantities.damaged },
        { condition: "LOST", qty: quantities.lost },
      ];

      for (const { condition, qty } of conditions) {
        if (qty <= 0) continue;

        // DAMAGED and LOST are created already VERIFIED — there is no shelf
        // count to confirm. Only GOOD waits for the end-of-day check.
        const autoVerified = condition !== "GOOD";

        const returnLine = await tx.returnLine.create({
          data: {
            returnTransactionId: transaction.id,
            itemId,
            condition,
            qty,
            eodStatus: autoVerified ? "VERIFIED" : "AWAITING_EOD",
            ...(autoVerified ? { eodCheckedByUserId: actor.id, eodCheckedAt: new Date() } : {}),
            note: quantities.note ?? null,
          },
          select: { id: true },
        });

        for (const allocation of allocateFifo(openLines, remaining, qty)) {
          await tx.returnAllocation.create({
            data: {
              returnLineId: returnLine.id,
              checkoutLineId: allocation.checkoutLineId,
              qty: allocation.qty,
            },
          });

          await tx.checkoutLine.update({
            where: { id: allocation.checkoutLineId },
            data: autoVerified
              ? { verifiedReturnedQty: { increment: allocation.qty } }
              : { pendingReturnedQty: { increment: allocation.qty } },
          });
        }
      }

      if (quantities.damaged > 0 || quantities.lost > 0) {
        // Written off. Neither goes back into available stock, and totalQty is
        // never reduced by loss — the item still exists, it is just unusable.
        await tx.item.update({
          where: { id: itemId },
          data: {
            ...(quantities.damaged > 0 && { damagedQty: { increment: quantities.damaged } }),
            ...(quantities.lost > 0 && { lostQty: { increment: quantities.lost } }),
          },
        });
      }

      settledTotal += settled;
      summaryParts.push(
        `${item.code}×${settled}${
          quantities.damaged || quantities.lost
            ? ` (${[
                quantities.damaged ? `${quantities.damaged} damaged` : null,
                quantities.lost ? `${quantities.lost} lost` : null,
              ]
                .filter(Boolean)
                .join(", ")})`
            : ""
        }`,
      );
    }

    /**
     * An AUTO-VERIFIED line settles the loan immediately, so it moves what is
     * on loan; a line awaiting the end-of-day check does not. Rather than
     * decide which happened, recompute — that is the whole point of deriving
     * the counter instead of adjusting it.
     */
    await syncOnLoan(tx, itemIds);

    const audit: AuditInput[] = [
      {
        action: "RETURN_SUBMITTED",
        entityType: "ReturnTransaction",
        entityId: transaction.id,
        subjectPersonSid: person.sid,
        requestId: data.requestId,
        summary: `Returned ${settledTotal} unit(s) for SID ${person.sid}: ${summaryParts.join(", ")}`,
        data: { items: summaryParts },
      },
    ];

    if (returnedBy) {
      audit.push({
        action: "RETURN_ON_BEHALF",
        entityType: "ReturnTransaction",
        entityId: transaction.id,
        subjectPersonSid: person.sid,
        requestId: data.requestId,
        summary: `SID ${returnedBy.sid} returned on behalf of SID ${person.sid}`,
        data: { loanOwnerSid: person.sid, returnedBySid: returnedBy.sid },
      });
    }

    return { result: { returnId: transaction.id, alreadyExisted: false }, audit };
  });
}

/** Where each returned thing goes back to, grouped the way it came out. */
export async function getShelvingList(returnId: string): Promise<ShelvingList | null> {
  const actor = await requireCapability("desk.checkin");

  const transaction = await db.returnTransaction.findUnique({
    where: { id: returnId },
    select: {
      id: true,
      status: true,
      createdAt: true,
      person: { select: { sid: true, firstName: true, surname: true, gender: true } },
      returnedBy: { select: { firstName: true, surname: true } },
      lines: {
        select: {
          itemId: true,
          qty: true,
          condition: true,
          /**
           * The box comes back through the ALLOCATION: that row records which
           * check-out this return repaid, and therefore which box it left in.
           * A line settled across two boxes reports the first — putting away
           * has to start somewhere, and the contents are listed right there.
           */
          allocations: {
            where: { reversedAt: null },
            select: {
              checkoutLine: { select: { boxId: true, box: { select: { label: true } } } },
            },
          },
          item: { select: { code: true, name: true } },
        },
      },
    },
  });
  if (!transaction) return null;
  requireSubjectInScope(actor, transaction.person.gender);

  const looseItemIds = transaction.lines
    .filter((l) => !l.allocations.some((a) => a.checkoutLine.boxId))
    .map((l) => l.itemId);
  const bags = await bagsFor(looseItemIds);

  const byBox = new Map<string, ShelvingGroup>();
  const loose: ShelvingLine[] = [];

  for (const line of transaction.lines) {
    const origin = line.allocations.find((a) => a.checkoutLine.boxId !== null)?.checkoutLine;
    const rendered: ShelvingLine = {
      itemId: line.itemId,
      code: line.item.code,
      name: line.item.name,
      qty: line.qty,
      condition: line.condition,
      boxId: origin?.boxId ?? null,
      boxLabel: origin?.box?.label ?? null,
      bags: origin?.boxId ? [] : (bags.get(line.itemId) ?? []),
    };

    if (!rendered.boxId) {
      loose.push(rendered);
      continue;
    }
    const group = byBox.get(rendered.boxId) ?? {
      boxId: rendered.boxId,
      boxLabel: rendered.boxLabel,
      lines: [],
    };
    group.lines.push(rendered);
    byBox.set(rendered.boxId, group);
  }

  const groups = [...byBox.values()].sort((a, b) =>
    (a.boxLabel ?? "").localeCompare(b.boxLabel ?? "", undefined, { numeric: true }),
  );
  for (const group of groups) group.lines.sort((a, b) => a.code.localeCompare(b.code));
  if (loose.length > 0) {
    loose.sort((a, b) => a.code.localeCompare(b.code));
    groups.push({ boxId: null, boxLabel: null, lines: loose });
  }

  return {
    returnId: transaction.id,
    createdAt: transaction.createdAt,
    status: transaction.status,
    personSid: transaction.person.sid,
    personName: `${transaction.person.firstName} ${transaction.person.surname}`.trim(),
    returnedByName: transaction.returnedBy
      ? `${transaction.returnedBy.firstName} ${transaction.returnedBy.surname}`.trim()
      : null,
    groups,
    totalUnits: transaction.lines.reduce((sum, line) => sum + line.qty, 0),
  };
}

/**
 * An unfinished return for this person, if there is one.
 *
 * The loan is settled the moment the return is submitted, before anything is
 * shelved — so one abandoned halfway has already reduced what they owe while
 * the physical items may be sitting on a table. Findable for the same reason a
 * collection is.
 */
export async function getOpenReturnFor(personId: string): Promise<ShelvingList | null> {
  await requireCapability("desk.checkin");
  const open = await db.returnTransaction.findFirst({
    where: { personId, status: "AWAITING_DROPOFF" },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  return open ? getShelvingList(open.id) : null;
}

/** Shelved. Terminal — a correction after this is a new record. */
export async function completeReturn(returnId: string): Promise<void> {
  const actor = await requireCapability("desk.checkin");

  await auditedTransaction(actor, async (tx) => {
    // Re-read inside the transaction: an id alone cannot tell you whether
    // another desk has already finished or cancelled this.
    /**
     * Lock the row whose STATE is being transitioned, BEFORE reading it.
     *
     * Re-reading alone is not enough: two desks acting at the same moment both
     * see the open status before either writes, and both proceed. The
     * end-of-day check had exactly this hole and it double-counted units into
     * a negative pending balance.
     */
    await tx.$queryRaw`SELECT id FROM "ReturnTransaction" WHERE id = ${returnId} FOR UPDATE`;

    const transaction = await tx.returnTransaction.findUnique({
      where: { id: returnId },
      select: { id: true, status: true, person: { select: { sid: true, gender: true } } },
    });
    if (!transaction) throw notFoundOrOutOfScope();
    requireSubjectInScope(actor, transaction.person.gender);

    if (transaction.status !== "AWAITING_DROPOFF") {
      throw new ServiceError(
        "INVALID_STATE",
        `This return is already ${transaction.status.toLowerCase().replace("_", " ")}.`,
      );
    }

    await tx.returnTransaction.update({
      where: { id: returnId },
      data: { status: "COMPLETED", completedAt: new Date() },
    });

    return {
      result: undefined,
      audit: {
        action: "RETURN_COMPLETED",
        entityType: "ReturnTransaction",
        entityId: returnId,
        subjectPersonSid: transaction.person.sid,
        summary: `Shelved for SID ${transaction.person.sid}`,
      },
    };
  });
}

/**
 * Cancelled before shelving. The loan reopens and they owe it again.
 *
 * Allocations are REVERSED, never deleted — a deleted row cannot be audited,
 * and the allocation is the evidence of what settled what. Damaged and lost
 * counts come back off the item, because those units were written off on the
 * strength of a return that is no longer standing.
 *
 * The BOX IS NOT un-collected. It genuinely went out; cancelling the return
 * puts the debt back, not the allocation.
 */
export async function cancelReturn(returnId: string, reason: string): Promise<void> {
  const actor = await requireCapability("desk.checkin");

  await auditedTransaction(actor, async (tx) => {
    /**
     * Lock the row whose STATE is being transitioned, BEFORE reading it.
     *
     * Re-reading alone is not enough: two desks acting at the same moment both
     * see the open status before either writes, and both proceed. The
     * end-of-day check had exactly this hole and it double-counted units into
     * a negative pending balance.
     */
    await tx.$queryRaw`SELECT id FROM "ReturnTransaction" WHERE id = ${returnId} FOR UPDATE`;

    const transaction = await tx.returnTransaction.findUnique({
      where: { id: returnId },
      select: {
        id: true,
        status: true,
        person: { select: { sid: true, gender: true } },
        lines: {
          select: {
            id: true,
            itemId: true,
            condition: true,
            qty: true,
            allocations: {
              where: { reversedAt: null },
              select: { id: true, checkoutLineId: true, qty: true },
            },
          },
        },
      },
    });
    if (!transaction) throw notFoundOrOutOfScope();
    requireSubjectInScope(actor, transaction.person.gender);

    if (transaction.status !== "AWAITING_DROPOFF") {
      throw new ServiceError(
        "INVALID_STATE",
        `This return is already ${transaction.status.toLowerCase().replace("_", " ")} and cannot be cancelled.`,
      );
    }

    await lockItems(tx, [...new Set(transaction.lines.map((line) => line.itemId))]);

    const now = new Date();
    let reversedUnits = 0;

    for (const line of transaction.lines) {
      const autoVerified = line.condition !== "GOOD";

      for (const allocation of line.allocations) {
        await tx.returnAllocation.update({
          where: { id: allocation.id },
          data: { reversedAt: now, reversedByUserId: actor.id },
        });
        await tx.checkoutLine.update({
          where: { id: allocation.checkoutLineId },
          data: autoVerified
            ? { verifiedReturnedQty: { decrement: allocation.qty } }
            : { pendingReturnedQty: { decrement: allocation.qty } },
        });
        reversedUnits += allocation.qty;
      }

      if (line.condition === "DAMAGED") {
        await tx.item.update({
          where: { id: line.itemId },
          data: { damagedQty: { decrement: line.qty } },
        });
      }
      if (line.condition === "LOST") {
        await tx.item.update({
          where: { id: line.itemId },
          data: { lostQty: { decrement: line.qty } },
        });
      }
    }

    await tx.returnTransaction.update({
      where: { id: returnId },
      data: { status: "CANCELLED", cancelReason: reason.trim() || null },
    });

    // Reversing an auto-verified allocation puts units back on loan; reversing
    // a pending one does not. Recomputed rather than reasoned about.
    await syncOnLoan(tx, [...new Set(transaction.lines.map((line) => line.itemId))]);

    return {
      result: undefined,
      audit: {
        action: "RETURN_CANCELLED",
        entityType: "ReturnTransaction",
        entityId: returnId,
        subjectPersonSid: transaction.person.sid,
        summary:
          `Cancelled return for SID ${transaction.person.sid} — ${reversedUnits} unit(s) owed again` +
          (reason ? `: ${reason}` : ""),
        data: { reason, reversedUnits },
      },
    };
  });
}

async function bagsFor(itemIds: readonly string[]): Promise<Map<string, string[]>> {
  const ids = [...new Set(itemIds)];
  if (ids.length === 0) return new Map();

  const rows = await db.bagItem.findMany({
    where: { itemId: { in: ids } },
    select: { itemId: true, bag: { select: { label: true } } },
  });

  const out = new Map<string, string[]>();
  for (const row of rows) out.set(row.itemId, [...(out.get(row.itemId) ?? []), row.bag.label]);
  for (const [, labels] of out) {
    labels.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }
  return out;
}
