import { z } from "zod";

import { db } from "@/lib/db";
import { whereToFind } from "@/lib/services/entitlements";
import { fromDbDate, isValidIsoDate, toDbDate, today } from "@/lib/dates";
import type { IsoDate } from "@/lib/dates";
import { ServiceError, notFoundOrOutOfScope } from "@/lib/errors";
import { availableForUpdate } from "@/lib/quantities";
import { requireCapability, requireSubjectInScope } from "@/lib/service";
import { auditedTransaction, lockItems } from "@/lib/tx";

/**
 * Check-out (docs/06-flow-check-out.md).
 *
 * The single most-used operation in the app. Two things it must never get
 * wrong:
 *
 *   1. STOCK COMMITS AT CONFIRMATION, not at handover. The volunteer confirms,
 *      then walks to the racks. If stock only committed on their return, a
 *      second desk could promise the same last unit while they walked.
 *
 *   2. ALL-OR-NOTHING. One unavailable line fails the whole transaction. A
 *      partial write would leave the volunteer holding a pick-list that does
 *      not match what was actually reserved.
 */

export const checkoutLineSchema = z.object({
  itemId: z.string().min(1),
  qty: z.coerce.number().int().min(1, "Quantity must be at least 1"),
  /**
   * Which box this line came out of. Null for anything added loose at the desk.
   * Kept on the line because props are returned box by box, and the same prop
   * can sit in several boxes — no read-time lookup can say which was opened.
   */
  boxId: z.string().min(1).nullable().optional(),
  expectedReturnDate: z.string().refine(isValidIsoDate, "Invalid date"),
});

export const confirmCheckoutSchema = z.object({
  /** Generated when the form OPENS, so a retry reuses it (NFR-06). */
  requestId: z.uuid(),
  personId: z.string().min(1),
  groupId: z.string().min(1).nullable().optional(),
  /** Which day they came for, so the pick-list can name the right box. */
  eventId: z.string().min(1).nullable().optional(),
  /**
   * Boxes and costume allocations being fulfilled by this collection.
   *
   * Passing them is what makes a collection terminal: without it the desk keeps
   * offering somebody a box they are already carrying.
   */
  boxIds: z.array(z.string().min(1)).optional(),
  costumeAllocationIds: z.array(z.string().min(1)).optional(),
  lines: z.array(checkoutLineSchema).min(1, "Add at least one item"),
});

export type ConfirmCheckoutInput = z.infer<typeof confirmCheckoutSchema>;

export interface PickListLine {
  itemId: string;
  code: string;
  name: string;
  qty: number;
  /** Box labels holding this prop. THE way a volunteer finds it. */
  boxes: string[];
  /** Bag labels holding this costume. Likewise. */
  bags: string[];
  expectedReturnDate: IsoDate;
}

/**
 * One stop on the walk.
 *
 * A box is a single physical object that was packed ahead: the volunteer picks
 * the whole thing up, and the contents matter only if something looks wrong. So
 * a box is ONE tickable stop with its items folded inside, not eight stops that
 * happen to share a label. Loose items and costumes have no box and stay
 * item-level, which is right — each is its own trip to a different bag.
 */
export interface PickGroup {
  /** Null for the loose group: costumes and anything added at the desk. */
  boxId: string | null;
  boxLabel: string | null;
  lines: PickListLine[];
}

export interface PickList {
  transactionId: string;
  /** When it was confirmed. An old one is an abandoned one. */
  createdAt: Date;
  status: "AWAITING_HANDOVER" | "COMPLETED" | "CANCELLED";
  personSid: string;
  personName: string;
  lines: PickListLine[];
  /** The same lines, as the stops the volunteer actually walks. */
  groups: PickGroup[];
}

/**
 * Confirms a check-out. Stock is committed here.
 *
 * Idempotent by `requestId`: a double-tap or a retry on bad tent wifi returns
 * the original transaction rather than booking the stock twice.
 */
export async function confirmCheckout(
  input: ConfirmCheckoutInput,
): Promise<{ transactionId: string; alreadyExisted: boolean }> {
  const actor = await requireCapability("desk.checkout");
  const data = confirmCheckoutSchema.parse(input);

  // Idempotency: if this requestId already produced a transaction, return it.
  const existing = await db.checkoutTransaction.findUnique({
    where: { requestId: data.requestId },
    select: { id: true },
  });
  if (existing) return { transactionId: existing.id, alreadyExisted: true };

  // One line per item — two lines for the same item would each pass the
  // availability check while together exceeding it.
  /**
   * Merged per (item, box), NOT per item.
   *
   * Two boxes holding the same prop stay two lines, because the return desk
   * settles a box at a time and a single merged line could not say how much of
   * it belonged to which. Loose additions merge together under a null box.
   */
  interface Merged {
    itemId: string;
    boxId: string | null;
    qty: number;
    expectedReturnDate: string;
  }
  const mergeKey = (itemId: string, boxId: string | null) => `${itemId}\u0000${boxId ?? ""}`;
  const merged = new Map<string, Merged>();
  for (const line of data.lines) {
    const boxId = line.boxId ?? null;
    const key = mergeKey(line.itemId, boxId);
    const current = merged.get(key);
    merged.set(key, {
      itemId: line.itemId,
      boxId,
      qty: (current?.qty ?? 0) + line.qty,
      // Earliest date wins: the person is accountable from the soonest deadline.
      expectedReturnDate:
        current && current.expectedReturnDate < line.expectedReturnDate
          ? current.expectedReturnDate
          : line.expectedReturnDate,
    });
  }

  /**
   * Stock is checked per ITEM, summed across boxes. Splitting the lines must
   * not split the availability check — two boxes each wanting five of the last
   * eight have to fail, and checking them one at a time would let both through.
   */
  const wantByItem = new Map<string, number>();
  for (const line of merged.values()) {
    wantByItem.set(line.itemId, (wantByItem.get(line.itemId) ?? 0) + line.qty);
  }

  return auditedTransaction(actor, async (tx) => {
    const person = await tx.person.findUnique({
      where: { id: data.personId },
      select: { id: true, sid: true, firstName: true, surname: true, gender: true, isActive: true },
    });
    if (!person) throw notFoundOrOutOfScope();
    requireSubjectInScope(actor, person.gender);
    if (!person.isActive) {
      throw new ServiceError("FORBIDDEN", "This person is inactive in the directory.");
    }

    const itemIds = [...wantByItem.keys()];
    // Lock BEFORE reading availability — reading without the lock held is
    // exactly the race that lets two desks oversell the last unit.
    await lockItems(tx, itemIds);

    const items = await tx.item.findMany({
      where: { id: { in: itemIds } },
      select: { id: true, code: true, name: true, isActive: true },
    });
    const itemsById = new Map(items.map((item) => [item.id, item]));

    for (const [itemId, want] of wantByItem) {
      const item = itemsById.get(itemId);
      if (!item || !item.isActive) {
        throw new ServiceError("NOT_FOUND", "One of those items no longer exists.");
      }

      const available = await availableForUpdate(tx, itemId);
      if (want > available) {
        // Name the item and the true figure — "insufficient stock" alone leaves
        // the volunteer guessing which of five lines is the problem.
        throw new ServiceError(
          "INSUFFICIENT_STOCK",
          `${item.code} ${item.name}: only ${available} available, ${want} requested.`,
        );
      }
    }

    /**
     * Claim the boxes FIRST, and under a lock.
     *
     * A box is one physical object: two desks must not both record handing it
     * over. Locking by id in a consistent order matches how items are locked,
     * so the two cannot deadlock against each other. Re-reading inside the
     * transaction is the actual guard — an id alone cannot tell you whether
     * somebody claimed it while this screen was open.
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
            `Box ${box.label} has already been collected. If that is wrong, it needs returning before it can go out again.`,
          );
        }
      }
      await tx.box.updateMany({
        where: { id: { in: boxIds }, collectedAt: null },
        data: { collectedAt: new Date(), collectedByPersonId: data.personId },
      });
    }

    const allocationIds = [...new Set(data.costumeAllocationIds ?? [])];
    if (allocationIds.length > 0) {
      await tx.costumeAllocation.updateMany({
        where: { id: { in: allocationIds }, collectedAt: null },
        data: { collectedAt: new Date(), collectedByPersonId: data.personId },
      });
    }

    const transaction = await tx.checkoutTransaction.create({
      data: {
        requestId: data.requestId,
        personId: person.id,
        performedByUserId: actor.id,
        groupId: data.groupId ?? null,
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

    /**
     * Stamp which check-out is holding each container.
     *
     * It has to happen after the transaction row exists, but inside the same
     * database transaction, so a claim can never end up without an owner. A
     * cancel then releases exactly the containers THIS check-out claimed, and
     * cannot free one another desk has since taken.
     */
    if (boxIds.length > 0) {
      await tx.box.updateMany({
        where: { id: { in: boxIds } },
        data: { collectedTxId: transaction.id },
      });
    }
    if (allocationIds.length > 0) {
      await tx.costumeAllocation.updateMany({
        where: { id: { in: allocationIds } },
        data: { collectedTxId: transaction.id },
      });
    }

    const totalUnits = [...merged.values()].reduce((sum, line) => sum + line.qty, 0);

    return {
      result: { transactionId: transaction.id, alreadyExisted: false },
      audit: {
        action: "CHECKOUT_CONFIRMED",
        entityType: "CheckoutTransaction",
        entityId: transaction.id,
        subjectPersonSid: person.sid,
        requestId: data.requestId,
        summary: `Checked out ${totalUnits} unit(s) across ${merged.size} item(s) to SID ${person.sid}`,
        data: {
          lines: [...merged.entries()].map(([itemId, line]) => ({
            code: itemsById.get(itemId)?.code,
            qty: line.qty,
            expectedReturnDate: line.expectedReturnDate,
          })),
        },
      },
    };
  });
}

/** The pick-list: what to collect and where, in walking order (FR-19). */
/**
 * An unfinished check-out for this person, if there is one.
 *
 * A confirmed check-out commits stock and claims the box BEFORE the volunteer
 * walks the tent (invariant 13) — otherwise a second desk promises the same
 * units while the first is still at the rack. The cost of that is real: close
 * the tab, drop the phone, or walk off mid-pick-list, and the collection sits
 * in AWAITING_HANDOVER holding a box that nothing on any screen can release.
 *
 * So every SID lookup asks whether one is already open. Recovery beats
 * prevention here, because a flat battery does not care how careful anybody was.
 */
export async function getOpenCheckoutFor(personId: string): Promise<PickList | null> {
  await requireCapability("desk.checkout");

  const open = await db.checkoutTransaction.findFirst({
    where: { personId, status: "AWAITING_HANDOVER" },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });
  return open ? getPickList(open.id) : null;
}

export async function getPickList(transactionId: string): Promise<PickList | null> {
  const actor = await requireCapability("desk.checkout");

  const transaction = await db.checkoutTransaction.findUnique({
    where: { id: transactionId },
    select: {
      id: true,
      status: true,
      createdAt: true,
      personId: true,
      eventId: true,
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

  if (!transaction) return null;
  requireSubjectInScope(actor, transaction.person.gender);

  /**
   * Where each line physically is. There are no shelf locations any more — a
   * prop is found by its box and a costume by its bag, so a pick-list line
   * without this is a line the volunteer cannot act on.
   */
  const where = await whereToFind(
    transaction.personId,
    transaction.lines.map((line) => line.itemId),
    transaction.eventId,
  );

  const lines: PickListLine[] = transaction.lines.map((line) => ({
    itemId: line.itemId,
    code: line.item.code,
    name: line.item.name,
    qty: line.qty,
    // A line that knows its own box says so, rather than listing every box the
    // prop happens to sit in — it came out of exactly one.
    boxes: line.box ? [line.box.label] : (where.get(line.itemId)?.boxes ?? []),
    bags: line.boxId ? [] : (where.get(line.itemId)?.bags ?? []),
    expectedReturnDate: fromDbDate(line.expectedReturnDate),
  }));

  /**
   * Grouped so one container is one stop: everything in Box 12 together, then
   * everything in Bag 7A, then anything loose. Replaces the rack-row-box
   * walking order, which no longer exists.
   */
  const stop = (l: PickListLine) => l.boxes[0] ?? l.bags[0] ?? "\uffff";
  lines.sort((a, b) => stop(a).localeCompare(stop(b), undefined, { numeric: true }) || a.code.localeCompare(b.code));

  /**
   * Boxes first, in label order, then the loose items. A walk that ends at the
   * bags is a walk with the heavy, awkward thing already in your arms.
   */
  const byBox = new Map<string, PickGroup>();
  const loose: PickListLine[] = [];
  for (const [index, line] of transaction.lines.entries()) {
    const rendered = lines[index]!;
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

  const groups: PickGroup[] = [...byBox.values()].sort((a, b) =>
    (a.boxLabel ?? "").localeCompare(b.boxLabel ?? "", undefined, { numeric: true }),
  );
  for (const group of groups) group.lines.sort((a, b) => a.code.localeCompare(b.code));
  loose.sort((a, b) => (a.bags[0] ?? "\uffff").localeCompare(b.bags[0] ?? "\uffff", undefined, { numeric: true }) || a.code.localeCompare(b.code));
  if (loose.length > 0) groups.push({ boxId: null, boxLabel: null, lines: loose });

  return {
    transactionId: transaction.id,
    createdAt: transaction.createdAt,
    status: transaction.status,
    groups,
    personSid: transaction.person.sid,
    personName: `${transaction.person.firstName} ${transaction.person.surname}`.trim(),
    lines,
  };
}

/** Handover confirmed — the end of the check-out (FR-22). */
export async function completeCheckout(transactionId: string): Promise<void> {
  const actor = await requireCapability("desk.checkout");

  await auditedTransaction(actor, async (tx) => {
    const transaction = await tx.checkoutTransaction.findUnique({
      where: { id: transactionId },
      select: { id: true, status: true, person: { select: { sid: true, gender: true } } },
    });
    if (!transaction) throw notFoundOrOutOfScope();
    requireSubjectInScope(actor, transaction.person.gender);

    // Re-read inside the transaction: a second tab may have finished it.
    if (transaction.status !== "AWAITING_HANDOVER") {
      throw new ServiceError(
        "INVALID_STATE",
        `This check-out is already ${transaction.status.toLowerCase().replace("_", " ")}.`,
      );
    }

    await tx.checkoutTransaction.update({
      where: { id: transactionId },
      data: { status: "COMPLETED", completedAt: new Date() },
    });

    return {
      result: undefined,
      audit: {
        action: "CHECKOUT_COMPLETED",
        entityType: "CheckoutTransaction",
        entityId: transactionId,
        subjectPersonSid: transaction.person.sid,
        summary: `Handed over to SID ${transaction.person.sid}`,
      },
    };
  });
}

/**
 * Abandons a confirmed check-out and RELEASES the stock.
 *
 * For when an item turns out not to be on the shelf. Without this, the system
 * believes stock is out that nobody is holding.
 */
export async function cancelCheckout(
  transactionId: string,
  reason: string,
): Promise<void> {
  const actor = await requireCapability("desk.checkout");

  await auditedTransaction(actor, async (tx) => {
    const transaction = await tx.checkoutTransaction.findUnique({
      where: { id: transactionId },
      select: {
        id: true,
        status: true,
        person: { select: { sid: true, gender: true } },
        lines: { select: { itemId: true } },
      },
    });
    if (!transaction) throw notFoundOrOutOfScope();
    requireSubjectInScope(actor, transaction.person.gender);

    if (transaction.status !== "AWAITING_HANDOVER") {
      throw new ServiceError(
        "INVALID_STATE",
        `This check-out is already ${transaction.status.toLowerCase().replace("_", " ")} and cannot be cancelled.`,
      );
    }

    await lockItems(tx, transaction.lines.map((line) => line.itemId));

    // CANCELLED stops counting against stock — see quantities.ts. The lines
    // stay for the record; nothing is deleted.
    await tx.checkoutTransaction.update({
      where: { id: transactionId },
      data: { status: "CANCELLED", cancelReason: reason.trim() || null },
    });

    /**
     * Release the containers this check-out was holding.
     *
     * Cancelling means nothing was handed over, so a box that is still sitting
     * on the shelf has to be collectable again — otherwise the lead's group
     * props vanish from the desk permanently and the only fix is the database.
     *
     * This is NOT the same as a return, where collection stays terminal
     * (invariant 13a): there the box genuinely went out. Scoped to this
     * transaction's own claims, so a cancel cannot free a container another
     * desk has since taken.
     */
    const released = await tx.box.updateMany({
      where: { collectedTxId: transactionId },
      data: { collectedAt: null, collectedByPersonId: null, collectedTxId: null },
    });
    const releasedCostumes = await tx.costumeAllocation.updateMany({
      where: { collectedTxId: transactionId },
      data: { collectedAt: null, collectedByPersonId: null, collectedTxId: null },
    });

    return {
      result: undefined,
      audit: {
        action: "CHECKOUT_CANCELLED",
        entityType: "CheckoutTransaction",
        entityId: transactionId,
        subjectPersonSid: transaction.person.sid,
        summary: `Cancelled check-out for SID ${transaction.person.sid} — stock released, ${released.count} box(es) and ${releasedCostumes.count} costume(s) collectable again${reason ? `: ${reason}` : ""}`,
        data: { reason, boxesReleased: released.count, costumesReleased: releasedCostumes.count },
      },
    };
  });
}

/** Today in the event timezone — computed on the SERVER, never the browser. */
export function eventToday(): IsoDate {
  return today();
}
