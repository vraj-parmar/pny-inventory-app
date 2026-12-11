import { z } from "zod";

import { db } from "@/lib/db";
import { fromDbDate, isValidIsoDate, toDbDate, type IsoDate } from "@/lib/dates";
import { ServiceError, notFoundOrOutOfScope } from "@/lib/errors";
import { availableForUpdateMany, syncOnLoan } from "@/lib/quantities";
import { requireCapability, requireSubjectInScope } from "@/lib/service";
import { auditedTransaction, lockItems } from "@/lib/tx";

/**
 * Handing things over.
 *
 * Two rules shape everything here, and both were paid for:
 *
 *   1. STOCK COMMITS AT CONFIRM, not at hand-over. The volunteer then walks the
 *      tent holding a list, and while they walk a second desk must not be able
 *      to promise the same units. The cost is that an abandoned collection sits
 *      in AWAITING_HANDOVER holding stock, which is why it can be found again
 *      and cancelled.
 *   2. A BOX IS CLAIMED THE SAME WAY, under a row lock, re-read inside the
 *      transaction. A box is one physical object; an id alone cannot tell you
 *      whether another desk claimed it while this screen was open.
 */

export const collectLineSchema = z.object({
  itemId: z.string().min(1),
  qty: z.coerce.number().int().min(1, "Quantity must be at least 1"),
  /**
   * Which box this line came out of. Null for anything added loose. Kept on
   * the line because props come back box by box, and the same prop can sit in
   * several boxes — no read-time lookup can say which one was opened.
   */
  boxId: z.string().min(1).nullable().optional(),
  expectedReturnDate: z.string().refine(isValidIsoDate, "Invalid date"),
});

export const confirmCollectionSchema = z.object({
  /** Minted when the form OPENS, so a retry reuses it rather than booking twice. */
  requestId: z.uuid(),
  personId: z.string().min(1),
  /** Which day they came for, so the fetch list names the right box. */
  eventId: z.string().min(1).nullable().optional(),
  /** The containers this hand-over settles. */
  boxIds: z.array(z.string().min(1)).optional(),
  costumeAllocationIds: z.array(z.string().min(1)).optional(),
  lines: z.array(collectLineSchema).min(1, "Add at least one item"),
});

export type ConfirmCollectionInput = z.infer<typeof confirmCollectionSchema>;

export interface FetchLine {
  itemId: string;
  code: string;
  name: string;
  qty: number;
  boxes: string[];
  bags: string[];
  expectedReturnDate: IsoDate;
}

/**
 * One stop on the walk. A box was packed ahead and is picked up whole, so it is
 * ONE tickable stop with its contents folded inside — not eight stops sharing a
 * label. Costumes and loose additions have no box and stay item-level, which is
 * right: each is its own trip to a different bag.
 */
export interface FetchGroup {
  boxId: string | null;
  boxLabel: string | null;
  lines: FetchLine[];
}

export interface FetchList {
  collectionId: string;
  createdAt: Date;
  status: "AWAITING_HANDOVER" | "COMPLETED" | "CANCELLED";
  personSid: string;
  personName: string;
  groups: FetchGroup[];
  totalUnits: number;
}

export async function confirmCollection(
  input: ConfirmCollectionInput,
): Promise<{ collectionId: string; alreadyExisted: boolean }> {
  const actor = await requireCapability("desk.checkout");
  const data = confirmCollectionSchema.parse(input);

  // Idempotency first, outside the transaction: a retry on tent wifi must find
  // the booking it already made rather than make a second one.
  const existing = await db.checkoutTransaction.findUnique({
    where: { requestId: data.requestId },
    select: { id: true },
  });
  if (existing) return { collectionId: existing.id, alreadyExisted: true };

  /**
   * Merged per (item, box), NOT per item. Two boxes holding the same prop stay
   * two settleable lines, because the return desk settles a box at a time and a
   * single merged line could not say how much belonged to which.
   */
  interface Merged {
    itemId: string;
    boxId: string | null;
    qty: number;
    expectedReturnDate: string;
  }
  const key = (itemId: string, boxId: string | null) => `${itemId}\u0000${boxId ?? ""}`;
  const merged = new Map<string, Merged>();
  for (const line of data.lines) {
    const boxId = line.boxId ?? null;
    const current = merged.get(key(line.itemId, boxId));
    merged.set(key(line.itemId, boxId), {
      itemId: line.itemId,
      boxId,
      qty: (current?.qty ?? 0) + line.qty,
      // Earliest date wins: accountable from the soonest deadline.
      expectedReturnDate:
        current && current.expectedReturnDate < line.expectedReturnDate
          ? current.expectedReturnDate
          : line.expectedReturnDate,
    });
  }

  /**
   * Stock is checked per ITEM, summed across boxes. Splitting the lines must
   * not split the check — two boxes each wanting five of the last eight have to
   * fail, and checking them one at a time would let both through.
   */
  const wantByItem = new Map<string, number>();
  for (const line of merged.values()) {
    wantByItem.set(line.itemId, (wantByItem.get(line.itemId) ?? 0) + line.qty);
  }

  return auditedTransaction(actor, async (tx) => {
    const person = await tx.person.findUnique({
      where: { id: data.personId },
      select: { id: true, sid: true, gender: true, isActive: true },
    });
    if (!person) throw notFoundOrOutOfScope();
    requireSubjectInScope(actor, person.gender);
    if (!person.isActive) {
      throw new ServiceError("FORBIDDEN", "This person is inactive in the directory.");
    }

    const itemIds = [...wantByItem.keys()];
    // Lock BEFORE reading availability. Reading without the lock held is
    // exactly the race that lets two desks oversell the last unit.
    await lockItems(tx, itemIds);

    const items = await tx.item.findMany({
      where: { id: { in: itemIds } },
      select: { id: true, code: true, name: true, isActive: true },
    });
    const itemsById = new Map(items.map((item) => [item.id, item]));

    /**
     * Lock the boxes too, and check them BEFORE stock.
     *
     * The LOCK order stays items, then boxes, ordered by id, the same order
     * everywhere, so two desks cannot deadlock (invariant 21). Only the order
     * of the CHECKS moves. A desk that lost a race waits on the item locks;
     * when the winner commits, its stock check would fail first and report
     * "only 0 available", which sends the volunteer looking for a stock
     * problem. Checking the box first gives the true reason: another desk has
     * just collected it. Re-reading inside the transaction is the real guard.
     */
    const boxIds = [...new Set(data.boxIds ?? [])].sort();
    if (boxIds.length > 0) {
      await tx.$queryRaw`SELECT id FROM "Box" WHERE id = ANY(${boxIds}::text[]) ORDER BY id FOR UPDATE`;

      const boxes = await tx.box.findMany({
        where: { id: { in: boxIds } },
        select: { id: true, label: true, collectedAt: true },
      });
      for (const box of boxes) {
        if (box.collectedAt) {
          throw new ServiceError(
            "INVALID_STATE",
            `Box ${box.label} has already been collected. Refresh to see what is left.`,
          );
        }
      }
    }

    /**
     * One query covering every item, not one per item.
     *
     * This runs with the item locks already held, so each extra round trip was
     * time a second desk spent blocked on the same crate. Reading them together
     * shortens the lock hold as well as cutting the queries.
     */
    const availableByItem = await availableForUpdateMany(tx, itemIds);

    for (const [itemId, want] of wantByItem) {
      const item = itemsById.get(itemId);
      if (!item || !item.isActive) {
        throw new ServiceError("NOT_FOUND", "One of those items no longer exists.");
      }
      const available = availableByItem.get(itemId) ?? 0;
      if (want > available) {
        // Name the item and the true figure — "insufficient stock" alone leaves
        // the volunteer guessing which of five lines is the problem.
        throw new ServiceError(
          "INSUFFICIENT_STOCK",
          `${item.code} ${item.name}: only ${available} available, ${want} requested.`,
        );
      }
    }

    // Claim the boxes once every check has passed. The rows are still locked
    // from above, and a failed confirm rolls the whole transaction back.
    if (boxIds.length > 0) {
      await tx.box.updateMany({
        where: { id: { in: boxIds }, collectedAt: null },
        data: { collectedAt: new Date(), collectedByPersonId: person.id },
      });
    }

    const allocationIds = [...new Set(data.costumeAllocationIds ?? [])];
    if (allocationIds.length > 0) {
      await tx.costumeAllocation.updateMany({
        where: { id: { in: allocationIds }, collectedAt: null },
        data: { collectedAt: new Date(), collectedByPersonId: person.id },
      });
    }

    const collection = await tx.checkoutTransaction.create({
      data: {
        requestId: data.requestId,
        personId: person.id,
        performedByUserId: actor.id,
        eventId: data.eventId ?? null,
        status: "AWAITING_HANDOVER",
        lines: {
          create: [...merged.values()].map((line) => ({
            personId: person.id,
            itemId: line.itemId,
            boxId: line.boxId,
            qty: line.qty,
            expectedReturnDate: toDbDate(line.expectedReturnDate),
          })),
        },
      },
      select: { id: true },
    });

    // Those lines are now on loan. Recomputed from the lines themselves rather
    // than incremented, and under the locks taken above.
    await syncOnLoan(tx, itemIds);

    /**
     * Stamp which collection is holding each container, inside the same
     * transaction so a claim can never end up without an owner. A cancel then
     * releases exactly what THIS collection claimed, and cannot free a box
     * another desk has since taken.
     */
    if (boxIds.length > 0) {
      await tx.box.updateMany({
        where: { id: { in: boxIds } },
        data: { collectedTxId: collection.id },
      });
    }
    if (allocationIds.length > 0) {
      await tx.costumeAllocation.updateMany({
        where: { id: { in: allocationIds } },
        data: { collectedTxId: collection.id },
      });
    }

    const totalUnits = [...merged.values()].reduce((sum, line) => sum + line.qty, 0);

    return {
      result: { collectionId: collection.id, alreadyExisted: false },
      audit: {
        action: "CHECKOUT_CONFIRMED",
        entityType: "CheckoutTransaction",
        entityId: collection.id,
        subjectPersonSid: person.sid,
        requestId: data.requestId,
        summary: `Collected ${totalUnits} unit(s) across ${wantByItem.size} item(s) for SID ${person.sid}`,
        data: {
          boxes: boxIds.length,
          costumes: allocationIds.length,
          lines: [...merged.values()].map((line) => ({
            code: itemsById.get(line.itemId)?.code,
            qty: line.qty,
          })),
        },
      },
    };
  });
}

/** The volunteer's walking list, grouped into stops. */
export async function getFetchList(collectionId: string): Promise<FetchList | null> {
  const actor = await requireCapability("desk.checkout");

  const collection = await db.checkoutTransaction.findUnique({
    where: { id: collectionId },
    select: {
      id: true,
      status: true,
      createdAt: true,
      person: { select: { sid: true, firstName: true, surname: true, gender: true } },
      lines: {
        select: {
          itemId: true,
          qty: true,
          boxId: true,
          expectedReturnDate: true,
          box: { select: { label: true } },
          item: { select: { code: true, name: true } },
        },
      },
    },
  });
  if (!collection) return null;
  requireSubjectInScope(actor, collection.person.gender);

  // Bags only for the loose lines: a line that came out of a box already knows
  // exactly where it was, and listing its bags would send somebody elsewhere.
  const looseItemIds = collection.lines.filter((l) => !l.boxId).map((l) => l.itemId);
  const bags = await bagsFor(looseItemIds);

  const byBox = new Map<string, FetchGroup>();
  const loose: FetchLine[] = [];

  for (const line of collection.lines) {
    const rendered: FetchLine = {
      itemId: line.itemId,
      code: line.item.code,
      name: line.item.name,
      qty: line.qty,
      boxes: line.box ? [line.box.label] : [],
      bags: line.boxId ? [] : (bags.get(line.itemId) ?? []),
      expectedReturnDate: fromDbDate(line.expectedReturnDate),
    };

    if (!line.boxId) {
      loose.push(rendered);
      continue;
    }
    const group = byBox.get(line.boxId) ?? {
      boxId: line.boxId,
      boxLabel: line.box?.label ?? null,
      lines: [],
    };
    group.lines.push(rendered);
    byBox.set(line.boxId, group);
  }

  // Boxes first, in label order, then the loose items. Ending at the bags means
  // ending with the heavy awkward thing already in your arms.
  const groups = [...byBox.values()].sort((a, b) =>
    (a.boxLabel ?? "").localeCompare(b.boxLabel ?? "", undefined, { numeric: true }),
  );
  for (const group of groups) group.lines.sort((a, b) => a.code.localeCompare(b.code));
  if (loose.length > 0) {
    loose.sort(
      (a, b) =>
        (a.bags[0] ?? "￿").localeCompare(b.bags[0] ?? "￿", undefined, {
          numeric: true,
        }) || a.code.localeCompare(b.code),
    );
    groups.push({ boxId: null, boxLabel: null, lines: loose });
  }

  return {
    collectionId: collection.id,
    createdAt: collection.createdAt,
    status: collection.status,
    personSid: collection.person.sid,
    personName: `${collection.person.firstName} ${collection.person.surname}`.trim(),
    groups,
    totalUnits: collection.lines.reduce((sum, line) => sum + line.qty, 0),
  };
}

/**
 * An unfinished collection for this person, if there is one.
 *
 * A confirmed collection holds stock and a box from the moment it is confirmed,
 * so one abandoned halfway is invisible damage: the box is gone from the desk
 * and nothing on any screen admits it exists. Every lookup asks, because a flat
 * battery does not care how careful anybody was.
 */
export async function getOpenCollectionFor(personId: string): Promise<FetchList | null> {
  await requireCapability("desk.checkout");
  const open = await db.checkoutTransaction.findFirst({
    where: { personId, status: "AWAITING_HANDOVER" },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  return open ? getFetchList(open.id) : null;
}

/** Handed over. Terminal — a correction after this is a return, not an edit. */
export async function completeCollection(collectionId: string): Promise<void> {
  const actor = await requireCapability("desk.checkout");

  await auditedTransaction(actor, async (tx) => {
    // Re-read inside the transaction: matching on an id alone cannot tell you
    // whether another desk has already finished or cancelled this.
    /**
     * Lock the row whose STATE is being transitioned, BEFORE reading it.
     *
     * Re-reading alone is not enough: two desks acting at the same moment both
     * see the open status before either writes, and both proceed. The
     * end-of-day check had exactly this hole and it double-counted units into
     * a negative pending balance.
     */
    await tx.$queryRaw`SELECT id FROM "CheckoutTransaction" WHERE id = ${collectionId} FOR UPDATE`;

    const collection = await tx.checkoutTransaction.findUnique({
      where: { id: collectionId },
      select: { id: true, status: true, person: { select: { sid: true, gender: true } } },
    });
    if (!collection) throw notFoundOrOutOfScope();
    requireSubjectInScope(actor, collection.person.gender);

    if (collection.status !== "AWAITING_HANDOVER") {
      throw new ServiceError(
        "INVALID_STATE",
        `This collection is already ${collection.status.toLowerCase().replace("_", " ")}.`,
      );
    }

    await tx.checkoutTransaction.update({
      where: { id: collectionId },
      data: { status: "COMPLETED", completedAt: new Date() },
    });

    return {
      result: undefined,
      audit: {
        action: "CHECKOUT_COMPLETED",
        entityType: "CheckoutTransaction",
        entityId: collectionId,
        subjectPersonSid: collection.person.sid,
        summary: `Handed over to SID ${collection.person.sid}`,
      },
    };
  });
}

/**
 * Cancelled before hand-over. Nothing left the shelf, so everything goes back.
 *
 * This is NOT the same as a return, where collection stays terminal: there the
 * box genuinely went out and coming back does not un-issue it. Here it never
 * left, so the box must become collectable again — otherwise the lead's group
 * props vanish from the desk permanently and only the database can fix it.
 */
export async function cancelCollection(collectionId: string, reason: string): Promise<void> {
  const actor = await requireCapability("desk.checkout");

  await auditedTransaction(actor, async (tx) => {
    /**
     * Lock the row whose STATE is being transitioned, BEFORE reading it.
     *
     * Re-reading alone is not enough: two desks acting at the same moment both
     * see the open status before either writes, and both proceed. The
     * end-of-day check had exactly this hole and it double-counted units into
     * a negative pending balance.
     */
    await tx.$queryRaw`SELECT id FROM "CheckoutTransaction" WHERE id = ${collectionId} FOR UPDATE`;

    const collection = await tx.checkoutTransaction.findUnique({
      where: { id: collectionId },
      select: {
        id: true,
        status: true,
        person: { select: { sid: true, gender: true } },
        lines: { select: { itemId: true } },
      },
    });
    if (!collection) throw notFoundOrOutOfScope();
    requireSubjectInScope(actor, collection.person.gender);

    if (collection.status !== "AWAITING_HANDOVER") {
      throw new ServiceError(
        "INVALID_STATE",
        `This collection is already ${collection.status.toLowerCase().replace("_", " ")} and cannot be cancelled.`,
      );
    }

    await lockItems(tx, collection.lines.map((line) => line.itemId));

    // CANCELLED stops counting against stock. The lines stay for the record.
    await tx.checkoutTransaction.update({
      where: { id: collectionId },
      data: { status: "CANCELLED", cancelReason: reason.trim() || null },
    });

    // The status change is what releases the stock, so the counter has to be
    // recomputed AFTER it — the lines themselves did not move.
    await syncOnLoan(tx, collection.lines.map((line) => line.itemId));

    // Scoped to what THIS collection claimed, so it cannot free a container
    // another desk has since taken.
    const boxes = await tx.box.updateMany({
      where: { collectedTxId: collectionId },
      data: { collectedAt: null, collectedByPersonId: null, collectedTxId: null },
    });
    const costumes = await tx.costumeAllocation.updateMany({
      where: { collectedTxId: collectionId },
      data: { collectedAt: null, collectedByPersonId: null, collectedTxId: null },
    });

    return {
      result: undefined,
      audit: {
        action: "CHECKOUT_CANCELLED",
        entityType: "CheckoutTransaction",
        entityId: collectionId,
        subjectPersonSid: collection.person.sid,
        summary:
          `Cancelled for SID ${collection.person.sid} — stock released, ` +
          `${boxes.count} box(es) and ${costumes.count} costume(s) collectable again` +
          (reason ? `: ${reason}` : ""),
        data: { reason, boxesReleased: boxes.count, costumesReleased: costumes.count },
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
