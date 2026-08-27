import { z } from "zod";

import type { EodFailReason, ReturnCondition } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { syncOnLoan } from "@/lib/quantities";
import { ServiceError, notFoundOrOutOfScope } from "@/lib/errors";
import { visibleGenders } from "@/lib/capabilities";
import { bagsForItems } from "@/lib/services/desk";
import { requireCapability, requireSubjectInScope } from "@/lib/service";
import { auditedTransaction, lockItems } from "@/lib/tx";

/**
 * The end-of-day check.
 *
 * The second pass over the day's returns. Until a return passes this check its
 * units are NOT available to lend again — which is the entire point: if they
 * turn out not to be on the shelf they go back to outstanding, and that only
 * works if nobody was allowed to lend them out meanwhile.
 *
 * VERIFIED and FAILED are TERMINAL, and every transition LOCKS THE LINE and
 * then re-reads it inside the transaction. Matching on the line id alone is not
 * enough — two checkers with the same stale list is all it takes — and neither
 * is re-reading without the lock, because both readers see AWAITING_EOD before
 * either writes.
 *
 * ALL-OR-NOTHING PER LINE. There is no partial verify — a nearly-right count is
 * failed and re-entered. Half-verifying would mean splitting allocations
 * proportionally, which is exactly the arithmetic this data model exists to
 * eliminate.
 */

/** A line unchecked for longer than this is flagged: stock nobody can lend. */
const STALE_AFTER_HOURS = 24;

export interface EodQueueLine {
  lineId: string;
  itemId: string;
  code: string;
  name: string;
  /**
   * Where it goes back. The check is done on foot and there are no shelf
   * positions any more, so without this a checker has a code and nowhere to go.
   */
  boxLabel: string | null;
  bagLabels: string[];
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

/**
 * How many lines one read will return.
 *
 * A cap has to exist — a checker cannot walk ten thousand rows on a phone — but
 * a SILENT cap is a different thing: it means some lines are never verified and
 * nothing on the screen admits it.
 */
export const EOD_QUEUE_LIMIT = 500;

export interface EodQueue {
  lines: EodQueueLine[];
  awaitingCount: number;
  staleCount: number;
  /**
   * Everything outstanding, ignoring the cap. When this exceeds `lines.length`
   * the screen says so — the alternative is a queue that looks finished and is
   * not.
   */
  totalOutstanding: number;
  truncated: boolean;
}

/**
 * The checker's queue.
 *
 * Defaults to EVERYTHING outstanding, not just today: it is a live queue that
 * gets cleared, not a report for a date.
 */
export async function getEodQueue(): Promise<EodQueue> {
  const actor = await requireCapability("eod.verify");
  const genders = visibleGenders(actor.genderScope);

  const staleBefore = new Date(Date.now() - STALE_AFTER_HOURS * 3_600_000);

  const where = {
    returnTransaction: {
      status: { not: "CANCELLED" as const },
      person: { gender: { in: genders } },
    },
    OR: [
      { eodStatus: "AWAITING_EOD" as const },
      // Damaged and lost are pre-verified but still shown, so a checker
      // seeing three items written off knows about it.
      {
        eodStatus: "VERIFIED" as const,
        condition: { not: "GOOD" as const },
        createdAt: { gte: staleBefore },
      },
    ],
  };

  const [rows, totalOutstanding] = await Promise.all([
    db.returnLine.findMany({
      where,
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
          select: {
            checkoutLine: { select: { box: { select: { label: true } } } },
          },
        },
        item: { select: { code: true, name: true, totalQty: true } },
        returnTransaction: {
          select: {
            person: { select: { sid: true, firstName: true, surname: true } },
            returnedBy: { select: { firstName: true, surname: true } },
          },
        },
      },
      /**
       * ORDERED, and the order is not decoration.
       *
       * Without an `orderBy` Postgres returns an arbitrary 500 rows, so past that
       * many outstanding lines a checker silently never saw some of them — and
       * which ones changed between refreshes. Oldest first means the cap drops
       * the newest arrivals, which are the ones most likely still on a trolley
       * rather than waiting on a shelf.
       *
       * The walking-order sort still happens in JS afterwards; this is only about
       * WHICH rows survive the cap.
       */
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: EOD_QUEUE_LIMIT,
    }),
    db.returnLine.count({ where }),
  ]);

  const bagsByItem = await bagsForItems(rows.map((row) => row.itemId));

  const lines: EodQueueLine[] = rows.map((row) => ({
    lineId: row.id,
    itemId: row.itemId,
    code: row.item.code,
    name: row.item.name,
    boxLabel:
      row.allocations.find((a) => a.checkoutLine.box)?.checkoutLine.box
        ?.label ?? null,
    bagLabels: bagsByItem.get(row.itemId) ?? [],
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
   * Walking order, which is now box order and then bag order. This used to sort
   * by rack and row; those columns no longer describe anywhere, so the checker
   * was walking a list ordered by a dead field — which is no order at all.
   */
  const stop = (line: EodQueueLine) =>
    line.boxLabel ?? line.bagLabels[0] ?? "￿";
  lines.sort(
    (a, b) =>
      stop(a).localeCompare(stop(b), undefined, { numeric: true }) ||
      a.code.localeCompare(b.code),
  );

  return {
    lines,
    totalOutstanding,
    truncated: totalOutstanding > lines.length,
    awaitingCount: lines.filter((line) => line.actionable).length,
    staleCount: lines.filter((line) => line.stale).length,
  };
}

/**
 * Claim a line for transition, or refuse.
 *
 * THE LOCK IS ON THE LINE, and it comes BEFORE the read. Re-reading alone is
 * not enough here: two checkers pressing verify at the same moment both read
 * AWAITING_EOD before either writes, and both proceed. That produced
 * `verifiedReturnedQty: 4, pendingReturnedQty: -2` from a two-unit return —
 * the units counted twice, the pending counter driven negative, and two units
 * of stock invented that nobody has.
 *
 * Locking the ITEM does not fix it, which is the trap: the item lock is held
 * further down and serialises the writes without stopping either from having
 * decided to write. The row that has to be locked is the one whose STATE is
 * being transitioned, and then re-read under that lock.
 */
async function loadActionableLine(
  tx: Parameters<Parameters<typeof auditedTransaction>[1]>[0],
  lineId: string,
) {
  await tx.$queryRaw`SELECT id FROM "ReturnLine" WHERE id = ${lineId} FOR UPDATE`;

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

    // Verifying is the moment units stop being on loan and go back into stock.
    await syncOnLoan(tx, [line.itemId]);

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
 * Numerically inert on the item — a pending return never made stock available,
 * so reversing it cannot take availability away. It only reopens the loan.
 */
export async function failLine(
  input: z.infer<typeof failLineSchema>,
): Promise<void> {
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

    /**
     * A no-op TODAY, and called anyway.
     *
     * Failing only decrements `pendingReturnedQty`, and `onLoan` is
     * `qty - verifiedReturnedQty`, so the number does not move — the units go
     * back to being owed, which is what a failed check means. But the rule for
     * this counter is that every path which touches the quantity columns
     * recomputes it, precisely so nobody has to hold that reasoning in their
     * head. One statement on a rare operation is a fair price for not having a
     * path where the sync was skipped on purpose.
     */
    await syncOnLoan(tx, [line.itemId]);

    return {
      result: undefined,
      audit: {
        action: "EOD_FAILED",
        entityType: "ReturnLine",
        entityId: data.lineId,
        subjectPersonSid: line.returnTransaction.person.sid,
        summary: `Failed check on ${line.qty} of ${line.item.code} for SID ${line.returnTransaction.person.sid} — ${data.reason}${data.note ? `: ${data.note}` : ""}`,
        data: {
          code: line.item.code,
          qty: line.qty,
          reason: data.reason,
          note: data.note ?? null,
        },
      },
    };
  });
}
