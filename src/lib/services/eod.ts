import { z } from "zod";

import type { EodFailReason, ReturnCondition } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { ServiceError, notFoundOrOutOfScope } from "@/lib/errors";
import { visibleGenders } from "@/lib/capabilities";
import { bagsForItems } from "@/lib/services/entitlements";
import { requireCapability, requireSubjectInScope } from "@/lib/service";
import { auditedTransaction, lockItems } from "@/lib/tx";

/**
 * End-of-day checks (docs/08-flow-eod-checks.md).
 *
 * The second pass over the day's returns. Until a return passes this check its
 * units are NOT available to lend again — which is the entire point: if they
 * turn out not to be on the shelf, they go back to outstanding, and that only
 * works if nobody was allowed to lend them out meanwhile.
 *
 * VERIFIED and FAILED are TERMINAL, and every transition re-reads the line
 * inside the transaction. Matching on the line id alone is not enough: two
 * checkers with the same stale list is all it takes, and a lock does not help
 * because it serialises writes without inferring intent.
 */

/** A line unchecked for longer than this is flagged — that is stock nobody can lend. */
const STALE_AFTER_HOURS = 24;

export interface EodQueueLine {
  lineId: string;
  itemId: string;
  code: string;
  name: string;
  /**
   * Where this unit belongs, as the tent now describes places. The check is
   * done on foot and there are no shelf locations any more, so without this the
   * checker has a code and a name and nowhere to go.
   */
  boxLabel: string | null;
  bagLabels: string[];
  rack: number | null;
  rowLetter: string | null;
  box: number | null;
  condition: ReturnCondition;
  /** What to count. */
  qty: number;
  /** Context: the item's full picture. */
  itemTotalQty: number;
  personSid: string;
  personName: string;
  returnedByName: string | null;
  returnedAt: Date;
  /** DAMAGED and LOST arrive already verified — shown for awareness only. */
  actionable: boolean;
  stale: boolean;
}

export interface EodQueue {
  lines: EodQueueLine[];
  awaitingCount: number;
  staleCount: number;
}

/**
 * The checker's queue.
 *
 * Defaults to EVERYTHING outstanding, not just today (Q-03: a live queue,
 * cleared daily). Grouped into walking order so the tent is walked once.
 */
export async function getEodQueue(): Promise<EodQueue> {
  const actor = await requireCapability("eod.verify");
  const genders = visibleGenders(actor.genderScope);

  const staleBefore = new Date(Date.now() - STALE_AFTER_HOURS * 3_600_000);

  const rows = await db.returnLine.findMany({
    where: {
      returnTransaction: {
        status: { not: "CANCELLED" },
        person: { gender: { in: genders } },
      },
      OR: [
        { eodStatus: "AWAITING_EOD" },
        // Damaged and lost are pre-verified but still shown, so a checker
        // seeing three items written off knows about it (A-06).
        { eodStatus: "VERIFIED", condition: { not: "GOOD" }, createdAt: { gte: staleBefore } },
      ],
    },
    select: {
      id: true,
      itemId: true,
      condition: true,
      qty: true,
      eodStatus: true,
      createdAt: true,
      // The box arrives through the allocation: that row records which
      // check-out this return repaid, and therefore which box it left in.
      allocations: {
        where: { reversedAt: null },
        select: { checkoutLine: { select: { box: { select: { label: true } } } } },
      },
      item: {
        select: { code: true, name: true, totalQty: true, rack: true, rowLetter: true, box: true },
      },
      returnTransaction: {
        select: {
          person: { select: { sid: true, firstName: true, surname: true } },
          returnedBy: { select: { firstName: true, surname: true } },
        },
      },
    },
    take: 500,
  });

  const bagsByItem = await bagsForItems(rows.map((row) => row.itemId));

  const lines: EodQueueLine[] = rows.map((row) => ({
    lineId: row.id,
    itemId: row.itemId,
    code: row.item.code,
    name: row.item.name,
    boxLabel: row.allocations.find((a) => a.checkoutLine.box)?.checkoutLine.box?.label ?? null,
    bagLabels: bagsByItem.get(row.itemId) ?? [],
    rack: row.item.rack,
    rowLetter: row.item.rowLetter,
    box: row.item.box,
    condition: row.condition,
    qty: row.qty,
    itemTotalQty: row.item.totalQty,
    personSid: row.returnTransaction.person.sid,
    personName:
      `${row.returnTransaction.person.firstName} ${row.returnTransaction.person.surname}`.trim(),
    returnedByName: row.returnTransaction.returnedBy
      ? `${row.returnTransaction.returnedBy.firstName} ${row.returnTransaction.returnedBy.surname}`.trim()
      : null,
    returnedAt: row.createdAt,
    actionable: row.eodStatus === "AWAITING_EOD",
    stale: row.eodStatus === "AWAITING_EOD" && row.createdAt < staleBefore,
  }));

  /**
   * Walking order, which is now box order and then bag order.
   *
   * This used to sort by rack and row. Those columns no longer describe
   * anywhere, so the checker was walking a list ordered by a dead field — which
   * is to say, in no order at all.
   */
  const stop = (line: EodQueueLine) => line.boxLabel ?? line.bagLabels[0] ?? "￿";
  lines.sort(
    (a, b) =>
      stop(a).localeCompare(stop(b), undefined, { numeric: true }) ||
      a.code.localeCompare(b.code),
  );

  return {
    lines,
    awaitingCount: lines.filter((line) => line.actionable).length,
    staleCount: lines.filter((line) => line.stale).length,
  };
}

/** Loads a line and refuses anything that is not still awaiting a check. */
async function loadActionableLine(
  tx: Parameters<Parameters<typeof auditedTransaction>[1]>[0],
  lineId: string,
) {
  const line = await tx.returnLine.findUnique({
    where: { id: lineId },
    select: {
      id: true,
      itemId: true,
      qty: true,
      condition: true,
      eodStatus: true,
      eodCheckedAt: true,
      eodCheckedByUserId: true,
      item: { select: { code: true, name: true } },
      returnTransaction: {
        select: { id: true, person: { select: { sid: true, gender: true } } },
      },
      allocations: {
        where: { reversedAt: null },
        select: { id: true, checkoutLineId: true, qty: true },
      },
    },
  });

  if (!line) throw notFoundOrOutOfScope();

  // THE GUARD. Re-read inside the transaction, every time.
  if (line.eodStatus !== "AWAITING_EOD") {
    const who = line.eodCheckedByUserId
      ? await tx.user.findUnique({
          where: { id: line.eodCheckedByUserId },
          select: { name: true, email: true },
        })
      : null;

    const when = line.eodCheckedAt
      ? line.eodCheckedAt.toISOString().slice(11, 16)
      : "earlier";

    throw new ServiceError(
      "INVALID_STATE",
      `Already ${line.eodStatus === "VERIFIED" ? "verified" : "failed"}${
        who ? ` by ${who.name ?? who.email}` : ""
      } at ${when}.`,
    );
  }

  return line;
}

/** The count matched: the units become available again. */
export async function verifyLine(lineId: string): Promise<void> {
  const actor = await requireCapability("eod.verify");

  await auditedTransaction(actor, async (tx) => {
    const line = await loadActionableLine(tx, lineId);
    requireSubjectInScope(actor, line.returnTransaction.person.gender);

    await lockItems(tx, [line.itemId]);

    // Quantities are re-checked at verification time, never trusted from
    // submission time.
    const allocated = line.allocations.reduce((sum, a) => sum + a.qty, 0);
    if (allocated !== line.qty) {
      throw new ServiceError(
        "INVALID_STATE",
        `This line's allocations no longer add up (${allocated} of ${line.qty}). Do not verify it — tell an admin.`,
      );
    }

    for (const allocation of line.allocations) {
      await tx.checkoutLine.update({
        where: { id: allocation.checkoutLineId },
        data: {
          pendingReturnedQty: { decrement: allocation.qty },
          verifiedReturnedQty: { increment: allocation.qty },
        },
      });
    }

    await tx.returnLine.update({
      where: { id: lineId },
      data: {
        eodStatus: "VERIFIED",
        eodCheckedByUserId: actor.id,
        eodCheckedAt: new Date(),
      },
    });

    return {
      result: undefined,
      audit: {
        action: "EOD_VERIFIED",
        entityType: "ReturnLine",
        entityId: lineId,
        subjectPersonSid: line.returnTransaction.person.sid,
        summary: `Verified ${line.qty} of ${line.item.code} returned by SID ${line.returnTransaction.person.sid}`,
        data: { code: line.item.code, qty: line.qty },
      },
    };
  });
}

export const failLineSchema = z.object({
  lineId: z.string().min(1),
  reason: z.enum(["NOT_ON_SHELF", "WRONG_QUANTITY", "WRONG_ITEM", "OTHER"]),
  note: z.string().trim().max(500).optional(),
});

/**
 * The count did not match: the return is unwound and the loan reopens.
 *
 * ALL-OR-NOTHING per line. There is no partial verify — the correct quantity is
 * entered as a fresh check-in. A half-verified line would mean splitting its
 * allocations proportionally, which is exactly the arithmetic this data model
 * exists to eliminate.
 *
 * Numerically inert on the item: a pending return never made stock available,
 * so reversing it cannot take availability away. It only reopens the loan.
 */
export async function failLine(input: z.infer<typeof failLineSchema>): Promise<void> {
  const actor = await requireCapability("eod.verify");
  const data = failLineSchema.parse(input);

  await auditedTransaction(actor, async (tx) => {
    const line = await loadActionableLine(tx, data.lineId);
    requireSubjectInScope(actor, line.returnTransaction.person.gender);

    await lockItems(tx, [line.itemId]);

    for (const allocation of line.allocations) {
      // Sets reversedAt — never deletes. A deleted row cannot be audited.
      await tx.returnAllocation.update({
        where: { id: allocation.id },
        data: { reversedAt: new Date(), reversedByUserId: actor.id },
      });
      await tx.checkoutLine.update({
        where: { id: allocation.checkoutLineId },
        data: { pendingReturnedQty: { decrement: allocation.qty } },
      });
    }

    await tx.returnLine.update({
      where: { id: data.lineId },
      data: {
        eodStatus: "FAILED",
        eodCheckedByUserId: actor.id,
        eodCheckedAt: new Date(),
        eodFailReason: data.reason as EodFailReason,
        eodNote: data.note ?? null,
      },
    });

    return {
      result: undefined,
      audit: {
        action: "EOD_FAILED",
        entityType: "ReturnLine",
        entityId: data.lineId,
        subjectPersonSid: line.returnTransaction.person.sid,
        summary: `Failed check on ${line.qty} of ${line.item.code} for SID ${line.returnTransaction.person.sid} — ${data.reason}${data.note ? `: ${data.note}` : ""}`,
        data: { code: line.item.code, qty: line.qty, reason: data.reason, note: data.note ?? null },
      },
    };
  });
}

