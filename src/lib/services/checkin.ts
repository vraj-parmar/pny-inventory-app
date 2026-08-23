import { z } from "zod";

import type { ReturnCondition } from "@/generated/prisma/client";
import type { AuditInput } from "@/lib/audit";
import { db } from "@/lib/db";
import { fromDbDate } from "@/lib/dates";
import type { IsoDate } from "@/lib/dates";
import { ServiceError, notFoundOrOutOfScope } from "@/lib/errors";
import { whereToFind } from "@/lib/services/entitlements";
import { compareLocation } from "@/lib/location";
import { requireCapability, requireSubjectInScope } from "@/lib/service";
import { auditedTransaction, lockItems } from "@/lib/tx";

/**
 * Check-in (docs/07-flow-check-in.md, docs/04-quantity-semantics.md).
 *
 * The subtlest code in the app. Four rules it must never break:
 *
 *  1. THE CAP IS PER PERSON AND ITEM — `stillOwed`, never the item total. In v1
 *     the client capped correctly and the server checked the item-wide total,
 *     so a holder could return more than their own share.
 *
 *  2. A RETURN RECORDS WHICH CHECK-OUT IT REPAYS. `ReturnAllocation` rows are
 *     written here, at the moment of return. v1 had no equivalent and re-guessed
 *     at read time; every guess was a bug waiting to happen.
 *
 *  3. FIFO ALLOCATES THE SETTLED AMOUNT TO THE EARLIEST DUE DATE, so the
 *     remainder sits on LATER dates. Backwards, and people stay flagged overdue
 *     after handing things back.
 *
 *  4. ONE RETURN LINE PER (ITEM, CONDITION). Not three counters on a row — a
 *     failed EoD check must reverse exactly one line, with no proportional
 *     arithmetic.
 */

/** Transactions whose lines still count as lent out. */
const OPEN_STATUSES = ["AWAITING_HANDOVER", "COMPLETED"] as const;

/** A box being handed back, or the loose group. One row on the return desk. */
export interface OutstandingGroup {
  boxId: string | null;
  boxLabel: string | null;
  items: OutstandingItem[];
}

export interface OutstandingItem {
  /**
   * Rows are per (BOX, item), not per item.
   *
   * Props go out box by box and come back box by box, so the desk settles a
   * box, not a shopping list. When the same prop is owed from two boxes those
   * are two rows — a single summed row could not say how much of it belonged
   * to which, and the volunteer holding one box would have to do the division
   * themselves. Null for anything taken loose.
   */
  boxId: string | null;
  boxLabel: string | null;
  itemId: string;
  code: string;
  name: string;
  rack: number | null;
  rowLetter: string | null;
  box: number | null;
  /**
   * Box and bag labels for this item, already formatted. The ONLY thing that
   * says where a physical object lives now that shelf locations are gone, so it
   * has to reach the return desk too — putting an item away is as much a
   * find-it problem as fetching it was.
   */
  where: string[];
  /** What they genuinely still have to hand back — the check-in cap. */
  stillOwed: number;
  /** Handed in, not yet EoD-verified. Display only. */
  awaitingEod: number;
  /** Earliest unmet deadline across their open lines. */
  dueDate: IsoDate | null;
}

/**
 * What this person still has out (FR-30).
 *
 * Returns `stillOwed`, never gross and never the item total. `awaitingEod` is
 * carried alongside so the screen can explain a reduced number — otherwise it
 * looks like data loss and someone starts hunting a bug that is not there.
 */
export async function getOutstanding(personId: string): Promise<OutstandingItem[]> {
  await requireCapability("desk.checkin");

  const rows = await db.$queryRaw<
    Array<{
      boxId: string | null;
      boxLabel: string | null;
      itemId: string;
      code: string;
      name: string;
      rack: number | null;
      rowLetter: string | null;
      box: number | null;
      stillOwed: bigint;
      awaitingEod: bigint;
      dueDate: Date | null;
    }>
  >`
    SELECT
      cl."boxId"                                                    AS "boxId",
      bx.label                                                      AS "boxLabel",
      i.id                                                          AS "itemId",
      i.code                                                        AS "code",
      i.name                                                        AS "name",
      i.rack                                                        AS "rack",
      i."rowLetter"                                                 AS "rowLetter",
      i.box                                                         AS "box",
      SUM(cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty")::bigint
                                                                    AS "stillOwed",
      SUM(cl."pendingReturnedQty")::bigint                          AS "awaitingEod",
      MIN(cl."expectedReturnDate") FILTER (
        WHERE cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty" > 0
      )                                                             AS "dueDate"
    FROM "CheckoutLine" cl
    JOIN "CheckoutTransaction" ct ON ct.id = cl."transactionId"
    JOIN "Item" i ON i.id = cl."itemId"
    LEFT JOIN "Box" bx ON bx.id = cl."boxId"
    WHERE cl."personId" = ${personId}
      AND ct.status = ANY(${OPEN_STATUSES}::"CheckoutStatus"[])
    GROUP BY cl."boxId", bx.label, i.id, i.code, i.name, i.rack, i."rowLetter", i.box
    HAVING SUM(cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty") > 0
        OR SUM(cl."pendingReturnedQty") > 0
  `;

  const where = await whereToFind(
    personId,
    rows.map((row) => row.itemId),
  );

  const items = rows.map((row) => ({
    boxId: row.boxId,
    boxLabel: row.boxLabel,
    itemId: row.itemId,
    code: row.code,
    name: row.name,
    rack: row.rack,
    rowLetter: row.rowLetter,
    box: row.box,
    where: [
      ...(where.get(row.itemId)?.boxes ?? []).map((label) => `Box ${label}`),
      ...(where.get(row.itemId)?.bags ?? []).map((label) => `Bag ${label}`),
    ],
    stillOwed: Number(row.stillOwed),
    awaitingEod: Number(row.awaitingEod),
    dueDate: row.dueDate ? fromDbDate(row.dueDate) : null,
  }));

  // Most urgent first — the desk works through what is overdue.
  items.sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"));
  return items;
}

/**
 * The same outstanding items, as the things the desk actually settles.
 *
 * A box comes back as one object, so it is one row with its contents folded
 * inside. Loose items keep their own row each, because they were taken one at
 * a time and there is nothing to fold them into.
 *
 * Boxes lead, in label order, and the loose group goes last: somebody handing
 * back a box wants to deal with the box.
 */
/**
 * The drop-off list as stops, exactly as the pick-list groups.
 *
 * Handing back is the same shape of job as fetching: a box is one object to
 * carry to one place. Making the two screens disagree about that would mean a
 * volunteer learning the layout twice.
 */
export function groupDropOff(lines: DropOffLine[]): DropOffGroup[] {
  const byBox = new Map<string, DropOffGroup>();
  const loose: DropOffLine[] = [];

  for (const line of lines) {
    if (!line.boxId) {
      loose.push(line);
      continue;
    }
    const group = byBox.get(line.boxId) ?? {
      boxId: line.boxId,
      boxLabel: line.boxLabel,
      lines: [],
    };
    group.lines.push(line);
    byBox.set(line.boxId, group);
  }

  const groups = [...byBox.values()].sort((a, b) =>
    (a.boxLabel ?? "").localeCompare(b.boxLabel ?? "", undefined, { numeric: true }),
  );
  for (const group of groups) group.lines.sort((a, b) => a.code.localeCompare(b.code));
  if (loose.length > 0) groups.push({ boxId: null, boxLabel: null, lines: loose });
  return groups;
}

export function groupOutstanding(items: OutstandingItem[]): OutstandingGroup[] {
  const byBox = new Map<string, OutstandingGroup>();
  const loose: OutstandingItem[] = [];

  for (const item of items) {
    if (!item.boxId) {
      loose.push(item);
      continue;
    }
    const group = byBox.get(item.boxId) ?? {
      boxId: item.boxId,
      boxLabel: item.boxLabel,
      items: [],
    };
    group.items.push(item);
    byBox.set(item.boxId, group);
  }

  const groups = [...byBox.values()].sort((a, b) =>
    (a.boxLabel ?? "").localeCompare(b.boxLabel ?? "", undefined, { numeric: true }),
  );
  for (const group of groups) group.items.sort((a, b) => a.code.localeCompare(b.code));
  if (loose.length > 0) groups.push({ boxId: null, boxLabel: null, items: loose });
  return groups;
}

export const checkinLineSchema = z.object({
  itemId: z.string().min(1),
  qtyGood: z.coerce.number().int().min(0).default(0),
  qtyDamaged: z.coerce.number().int().min(0).default(0),
  qtyLost: z.coerce.number().int().min(0).default(0),
  note: z.string().trim().max(500).optional(),
});

export const submitCheckinSchema = z.object({
  requestId: z.uuid(),
  /** Whose loan is being settled. */
  personId: z.string().min(1),
  /** Who physically handed the items in, when that is someone else (FR-39). */
  returnedByPersonId: z.string().min(1).nullable().optional(),
  lines: z.array(checkinLineSchema).min(1, "Nothing selected"),
});

export type SubmitCheckinInput = z.infer<typeof submitCheckinSchema>;

export interface DropOffLine {
  itemId: string;
  code: string;
  name: string;
  qty: number;
  condition: ReturnCondition;
  /** Which box it came out of, so it goes back where it belongs. */
  boxId: string | null;
  boxLabel: string | null;
  rack: number | null;
  rowLetter: string | null;
  box: number | null;
}

/** A box being put away, or the loose group. Mirrors the pick-list's stops. */
export interface DropOffGroup {
  boxId: string | null;
  boxLabel: string | null;
  lines: DropOffLine[];
}

export interface DropOffList {
  transactionId: string;
  status: "AWAITING_DROPOFF" | "COMPLETED" | "CANCELLED";
  personSid: string;
  personName: string;
  returnedByName: string | null;
  lines: DropOffLine[];
  /** The same lines, as the stops the volunteer walks putting things away. */
  groups: DropOffGroup[];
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
    // Should be unreachable: the cap is checked before allocating.
    throw new ServiceError(
      "EXCEEDS_OUTSTANDING",
      "That is more than this person still has out.",
    );
  }

  return allocations;
}

export async function submitCheckin(
  input: SubmitCheckinInput,
): Promise<{ transactionId: string; alreadyExisted: boolean }> {
  const actor = await requireCapability("desk.checkin");
  const data = submitCheckinSchema.parse(input);

  const existing = await db.returnTransaction.findUnique({
    where: { requestId: data.requestId },
    select: { id: true },
  });
  if (existing) return { transactionId: existing.id, alreadyExisted: true };

  // Merge duplicate lines for one item, as check-out does.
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
      select: { id: true, sid: true, firstName: true, surname: true, gender: true },
    });
    if (!person) throw notFoundOrOutOfScope();
    // Scoping follows the LOAN OWNER, not whoever is standing at the desk.
    requireSubjectInScope(actor, person.gender);

    let returnedBy: { id: string; sid: string; firstName: string; surname: string } | null = null;

    // Nobody returns on their own behalf. If the two are the same person this
    // is simply an ordinary return, so `returnedByPersonId` is normalised to
    // null rather than rejected — the desk's intent is unambiguous and refusing
    // it would only be pedantry. Recording it would be worse: a
    // RETURN_ON_BEHALF entry saying someone acted for themselves is noise in
    // the one log that has to stay trustworthy.
    if (data.returnedByPersonId && data.returnedByPersonId !== person.id) {
      const found = await tx.person.findUnique({
        where: { id: data.returnedByPersonId },
        select: { id: true, sid: true, firstName: true, surname: true, gender: true },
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

      // FIFO order: earliest deadline first, then oldest line. Allocating the
      // SETTLED amount to the earliest date leaves the remainder on later ones.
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
        // count to confirm (A-06). Only GOOD waits for the EoD check.
        const autoVerified = condition !== "GOOD";

        const returnLine = await tx.returnLine.create({
          data: {
            returnTransactionId: transaction.id,
            itemId,
            condition,
            qty,
            eodStatus: autoVerified ? "VERIFIED" : "AWAITING_EOD",
            ...(autoVerified
              ? { eodCheckedByUserId: actor.id, eodCheckedAt: new Date() }
              : {}),
            note: quantities.note ?? null,
          },
          select: { id: true },
        });

        const allocations = allocateFifo(openLines, remaining, qty);

        for (const allocation of allocations) {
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
        await tx.item.update({
          where: { id: itemId },
          data: {
            ...(quantities.damaged > 0 && {
              damagedQty: { increment: quantities.damaged },
            }),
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

    return {
      result: { transactionId: transaction.id, alreadyExisted: false },
      audit,
    };
  });
}

/** Where each returned item goes back to, in walking order (FR-35). */
export async function getDropOffList(
  transactionId: string,
): Promise<DropOffList | null> {
  const actor = await requireCapability("desk.checkin");

  const transaction = await db.returnTransaction.findUnique({
    where: { id: transactionId },
    select: {
      id: true,
      status: true,
      person: { select: { sid: true, firstName: true, surname: true, gender: true } },
      returnedBy: { select: { firstName: true, surname: true } },
      lines: {
        select: {
          itemId: true,
          qty: true,
          condition: true,
          /**
           * The box comes back through the ALLOCATION, because that is the row
           * recording which check-out this return repays. A line settled across
           * two boxes reports the first — putting away has to start somewhere,
           * and the contents are listed right there to sort out the remainder.
           */
          allocations: {
            where: { reversedAt: null },
            select: {
              checkoutLine: { select: { boxId: true, box: { select: { label: true } } } },
            },
          },
          item: { select: { code: true, name: true, rack: true, rowLetter: true, box: true } },
        },
      },
    },
  });

  if (!transaction) return null;
  requireSubjectInScope(actor, transaction.person.gender);

  const lines: DropOffLine[] = transaction.lines.map((line) => {
    const origin = line.allocations.find((a) => a.checkoutLine.boxId !== null)?.checkoutLine;
    return {
      itemId: line.itemId,
      code: line.item.code,
      name: line.item.name,
      qty: line.qty,
      condition: line.condition,
      boxId: origin?.boxId ?? null,
      boxLabel: origin?.box?.label ?? null,
      rack: line.item.rack,
      rowLetter: line.item.rowLetter,
      box: line.item.box,
    };
  });

  lines.sort(compareLocation);

  return {
    groups: groupDropOff(lines),
    transactionId: transaction.id,
    status: transaction.status,
    personSid: transaction.person.sid,
    personName: `${transaction.person.firstName} ${transaction.person.surname}`.trim(),
    returnedByName: transaction.returnedBy
      ? `${transaction.returnedBy.firstName} ${transaction.returnedBy.surname}`.trim()
      : null,
    lines,
  };
}

export async function completeCheckin(transactionId: string): Promise<void> {
  const actor = await requireCapability("desk.checkin");

  await auditedTransaction(actor, async (tx) => {
    const transaction = await tx.returnTransaction.findUnique({
      where: { id: transactionId },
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
      where: { id: transactionId },
      data: { status: "COMPLETED", completedAt: new Date() },
    });

    return {
      result: undefined,
      audit: {
        action: "RETURN_COMPLETED",
        entityType: "ReturnTransaction",
        entityId: transactionId,
        subjectPersonSid: transaction.person.sid,
        summary: `Return shelved for SID ${transaction.person.sid}`,
      },
    };
  });
}

/**
 * Abandons a submitted return: reverses the allocations and REOPENS the loan.
 *
 * Reversal sets `reversedAt` and never deletes — a deleted row cannot be
 * audited, and "this was recorded then unwound" is exactly what someone needs
 * to explain later.
 */
export async function cancelCheckin(
  transactionId: string,
  reason: string,
): Promise<void> {
  const actor = await requireCapability("desk.checkin");

  await auditedTransaction(actor, async (tx) => {
    const transaction = await tx.returnTransaction.findUnique({
      where: { id: transactionId },
      select: {
        id: true,
        status: true,
        person: { select: { sid: true, gender: true } },
        lines: {
          select: {
            id: true,
            itemId: true,
            qty: true,
            condition: true,
            eodStatus: true,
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
        "Only a return that has not been shelved can be cancelled.",
      );
    }

    await lockItems(tx, transaction.lines.map((line) => line.itemId));

    for (const line of transaction.lines) {
      const wasVerified = line.eodStatus === "VERIFIED";

      for (const allocation of line.allocations) {
        await tx.returnAllocation.update({
          where: { id: allocation.id },
          data: { reversedAt: new Date(), reversedByUserId: actor.id },
        });
        await tx.checkoutLine.update({
          where: { id: allocation.checkoutLineId },
          data: wasVerified
            ? { verifiedReturnedQty: { decrement: allocation.qty } }
            : { pendingReturnedQty: { decrement: allocation.qty } },
        });
      }

      // Undo the damaged/lost counters this return added.
      if (line.condition === "DAMAGED") {
        await tx.item.update({
          where: { id: line.itemId },
          data: { damagedQty: { decrement: line.qty } },
        });
      } else if (line.condition === "LOST") {
        await tx.item.update({
          where: { id: line.itemId },
          data: { lostQty: { decrement: line.qty } },
        });
      }
    }

    await tx.returnTransaction.update({
      where: { id: transactionId },
      data: { status: "CANCELLED", cancelReason: reason.trim() || null },
    });

    return {
      result: undefined,
      audit: {
        action: "RETURN_CANCELLED",
        entityType: "ReturnTransaction",
        entityId: transactionId,
        subjectPersonSid: transaction.person.sid,
        summary: `Cancelled return for SID ${transaction.person.sid} — loan reopened${reason ? `: ${reason}` : ""}`,
        data: { reason },
      },
    };
  });
}
