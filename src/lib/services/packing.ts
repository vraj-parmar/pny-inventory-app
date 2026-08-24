import { z } from "zod";

import { isFullyCounted, issuableUnits } from "@/lib/boxes";
import { db } from "@/lib/db";
import { fromDbDate, type IsoDate } from "@/lib/dates";
import { ServiceError } from "@/lib/errors";
import { requireCapability } from "@/lib/service";
import { auditedTransaction } from "@/lib/tx";

/**
 * Packing a box.
 *
 * The moment a plan becomes a fact. Until somebody opens the crate and counts
 * it, `plannedQty` is a number typed into a spreadsheet; after, `packedQty` is
 * what is actually in there, and from then on it is what the desk hands over,
 * what the person is charged and what they owe back.
 *
 * PACKING IS NOT A GATE. An unpacked box stays collectable, flagged "not packed
 * yet" on the desk. A packing team running late must never be able to stall the
 * front door — the count is a quality record, not a permission.
 *
 * WHO. `box.pack` is held from VOLUNTEER up, because this happens in a store
 * room on a phone and the people doing it are whoever is in the room. It is
 * deliberately weaker than `item.manage`: a packer records what they FOUND and
 * cannot change what the box is supposed to hold.
 *
 * AUDIT. One row when a box is declared packed or un-packed, carrying the
 * counts. Ticking a single line writes nothing — a tick is a revisable draft,
 * and a row per tick would bury the entry that matters, which is the exact harm
 * invariant 20a exists to prevent.
 */

export interface PackingLine {
  boxItemId: string;
  itemId: string;
  code: string;
  name: string;
  plannedQty: number;
  /** Null until somebody counts it. Not zero — zero means "looked, none there". */
  packedQty: number | null;
}

export interface PackingBox {
  boxId: string;
  label: string;
  groupName: string | null;
  eventId: string;
  eventName: string;
  eventDate: IsoDate;
  leadName: string;
  leadSid: string;
  isPacked: boolean;
  packedAt: Date | null;
  /** Handed over already. Nothing here can be touched. */
  isCollected: boolean;
  lines: PackingLine[];
  /** Every line counted, so "Mark packed" can be offered. */
  fullyCounted: boolean;
  /** What this box would hand over as it stands. */
  units: number;
}

export interface PackingQueueRow {
  boxId: string;
  label: string;
  groupName: string | null;
  eventName: string;
  eventDate: IsoDate;
  leadName: string;
  itemCount: number;
  isPacked: boolean;
  countedLines: number;
}

export interface PackingQueue {
  events: Array<{ id: string; name: string; date: IsoDate }>;
  rows: PackingQueueRow[];
  /** How many are still to do, ignoring the current filter. */
  outstanding: number;
}

export interface PackingFilters {
  eventId?: string;
  /** "todo" is the default: the queue is a to-do list, not an archive. */
  state?: "todo" | "packed" | "all";
  search?: string;
}

/**
 * The queue.
 *
 * Note there is no gender scoping here, and that is deliberate — a box is a
 * crate of props, and counting one is not serving anybody. The lead's name
 * appears only so the packer knows whose crate they are holding, and no phone
 * number reaches this screen.
 */
export async function getPackingQueue(filters: PackingFilters = {}): Promise<PackingQueue> {
  await requireCapability("box.pack");

  const state = filters.state ?? "todo";
  const search = filters.search?.trim() ?? "";

  const [events, boxes, outstanding] = await Promise.all([
    db.event.findMany({
      where: { isActive: true },
      orderBy: [{ date: "asc" }, { sortOrder: "asc" }],
      select: { id: true, name: true, date: true },
    }),
    db.box.findMany({
      where: {
        event: { isActive: true },
        // A collected box is out of the building. Nothing to pack.
        collectedAt: null,
        ...(filters.eventId ? { eventId: filters.eventId } : {}),
        ...(state === "all" ? {} : { isPacked: state === "packed" }),
        ...(search
          ? {
              OR: [
                { label: { contains: search, mode: "insensitive" as const } },
                { groupName: { contains: search, mode: "insensitive" as const } },
                { leadPerson: { sid: { contains: search, mode: "insensitive" as const } } },
                { leadPerson: { firstName: { contains: search, mode: "insensitive" as const } } },
                { leadPerson: { surname: { contains: search, mode: "insensitive" as const } } },
              ],
            }
          : {}),
      },
      orderBy: [{ event: { date: "asc" } }, { label: "asc" }],
      select: {
        id: true,
        label: true,
        groupName: true,
        isPacked: true,
        event: { select: { name: true, date: true } },
        leadPerson: { select: { firstName: true, surname: true } },
        items: { select: { packedQty: true } },
      },
    }),
    db.box.count({
      where: { event: { isActive: true }, collectedAt: null, isPacked: false },
    }),
  ]);

  return {
    events: events.map((e) => ({ id: e.id, name: e.name, date: fromDbDate(e.date) })),
    rows: boxes.map((box) => ({
      boxId: box.id,
      label: box.label,
      groupName: box.groupName,
      eventName: box.event.name,
      eventDate: fromDbDate(box.event.date),
      leadName: `${box.leadPerson.firstName} ${box.leadPerson.surname}`.trim(),
      itemCount: box.items.length,
      isPacked: box.isPacked,
      countedLines: box.items.filter((i) => i.packedQty !== null).length,
    })),
    outstanding,
  };
}

/** One box, open for counting. */
export async function getBoxToPack(boxId: string): Promise<PackingBox | null> {
  await requireCapability("box.pack");

  const box = await db.box.findUnique({
    where: { id: boxId },
    select: {
      id: true,
      label: true,
      groupName: true,
      isPacked: true,
      packedAt: true,
      collectedAt: true,
      event: { select: { id: true, name: true, date: true } },
      leadPerson: { select: { firstName: true, surname: true, sid: true } },
      items: {
        orderBy: { item: { code: "asc" } },
        select: {
          id: true,
          plannedQty: true,
          packedQty: true,
          item: { select: { id: true, code: true, name: true } },
        },
      },
    },
  });

  if (!box) return null;

  const lines: PackingLine[] = box.items.map((line) => ({
    boxItemId: line.id,
    itemId: line.item.id,
    code: line.item.code,
    name: line.item.name,
    plannedQty: line.plannedQty,
    packedQty: line.packedQty,
  }));

  return {
    boxId: box.id,
    label: box.label,
    groupName: box.groupName,
    eventId: box.event.id,
    eventName: box.event.name,
    eventDate: fromDbDate(box.event.date),
    leadName: `${box.leadPerson.firstName} ${box.leadPerson.surname}`.trim(),
    leadSid: box.leadPerson.sid,
    isPacked: box.isPacked,
    packedAt: box.packedAt,
    isCollected: box.collectedAt !== null,
    lines,
    fullyCounted: isFullyCounted(lines),
    units: issuableUnits(lines, box.isPacked),
  };
}

const countSchema = z.object({
  boxItemId: z.string().min(1),
  /**
   * Null clears a count back to "not looked at". Zero is a real answer meaning
   * the item is not in the crate, and the two must stay distinguishable.
   */
  packedQty: z.number().int().min(0).max(100_000).nullable(),
});

/**
 * Record one line's count.
 *
 * Saves on the spot, one line at a time. A packer counts an item, records it
 * and walks to the next shelf; losing eleven counts to a page reload in a store
 * room with no signal is the failure this design is aimed at.
 *
 * No audit row — see the note at the top of this file.
 */
export async function setPackedQty(input: z.input<typeof countSchema>): Promise<PackingLine> {
  await requireCapability("box.pack");
  const { boxItemId, packedQty } = countSchema.parse(input);

  /**
   * Re-read the box's state inside the transaction (invariant 10). An id alone
   * cannot tell you whether another desk collected this crate while the packing
   * screen sat open on somebody's phone.
   */
  return db.$transaction(async (tx) => {
    const line = await tx.boxItem.findUnique({
      where: { id: boxItemId },
      select: {
        id: true,
        plannedQty: true,
        item: { select: { id: true, code: true, name: true } },
        box: { select: { id: true, collectedAt: true } },
      },
    });

    if (!line) throw new ServiceError("NOT_FOUND", "That line is no longer in the box.");
    if (line.box.collectedAt) {
      throw new ServiceError(
        "INVALID_STATE",
        "This box has already been handed over — its contents cannot be changed.",
      );
    }

    const updated = await tx.boxItem.update({
      where: { id: boxItemId },
      data: { packedQty },
      select: { packedQty: true },
    });

    return {
      boxItemId: line.id,
      itemId: line.item.id,
      code: line.item.code,
      name: line.item.name,
      plannedQty: line.plannedQty,
      packedQty: updated.packedQty,
    };
  });
}

export interface MarkPackedResult {
  boxId: string;
  label: string;
  isPacked: boolean;
  units: number;
  shortLines: number;
}

/**
 * Declare a box packed.
 *
 * The transition that makes the counts load-bearing, so everything is re-read
 * under a lock first: a box collected while this screen was open must not
 * silently acquire a set of counts nobody applied to what physically left.
 */
export async function markPacked(boxId: string): Promise<MarkPackedResult> {
  const actor = await requireCapability("box.pack");

  return auditedTransaction(actor, async (tx) => {
    const box = await claimBox(tx, boxId);

    if (box.isPacked) {
      throw new ServiceError("INVALID_STATE", `Box ${box.label} is already packed.`);
    }

    const lines = await tx.boxItem.findMany({
      where: { boxId },
      select: { plannedQty: true, packedQty: true, item: { select: { code: true } } },
    });

    if (lines.length === 0) {
      throw new ServiceError(
        "INVALID_STATE",
        `Box ${box.label} has nothing in it. Add its contents before packing it.`,
      );
    }
    if (!isFullyCounted(lines)) {
      const missing = lines.filter((l) => l.packedQty === null).length;
      throw new ServiceError(
        "VALIDATION_FAILED",
        `${missing} item${missing === 1 ? " has" : "s have"} not been counted yet.`,
      );
    }

    await tx.box.update({
      where: { id: boxId },
      data: { isPacked: true, packedAt: new Date(), packedByUserId: actor.id },
    });

    const units = issuableUnits(lines, true);
    const shortLines = lines.filter((l) => (l.packedQty ?? 0) < l.plannedQty).length;
    const planned = lines.reduce((sum, l) => sum + l.plannedQty, 0);

    return {
      result: { boxId, label: box.label, isPacked: true, units, shortLines },
      audit: {
        action: "BOX_PACKED" as const,
        entityType: "Box",
        entityId: boxId,
        summary:
          `Box ${box.label} packed: ${units} of ${planned} unit(s) found across ` +
          `${lines.length} line(s)` +
          (shortLines > 0 ? `, ${shortLines} short` : ""),
        data: {
          label: box.label,
          lines: lines.length,
          plannedUnits: planned,
          packedUnits: units,
          shortLines,
        },
      },
    };
  });
}

/**
 * Put a box back in the queue.
 *
 * The counts are KEPT. A box marked packed by a mistaken tap should cost one tap
 * to undo, not a re-count of twelve shelves. What comes back is the ability to
 * change the numbers — and, until it is packed again, the desk goes back to
 * offering the plan.
 */
export async function unpackBox(boxId: string): Promise<MarkPackedResult> {
  const actor = await requireCapability("box.pack");

  return auditedTransaction(actor, async (tx) => {
    const box = await claimBox(tx, boxId);

    if (!box.isPacked) {
      throw new ServiceError("INVALID_STATE", `Box ${box.label} is not packed.`);
    }

    await tx.box.update({
      where: { id: boxId },
      data: { isPacked: false, packedAt: null, packedByUserId: null },
    });

    return {
      result: { boxId, label: box.label, isPacked: false, units: 0, shortLines: 0 },
      audit: {
        action: "BOX_PACKED" as const,
        entityType: "Box",
        entityId: boxId,
        summary: `Box ${box.label} un-packed and returned to the packing queue`,
        data: { label: box.label, unpacked: true },
      },
    };
  });
}

/**
 * Lock a box and re-read it before a transition.
 *
 * Invariant 10, and a lock alone would not be enough on its own: it serialises
 * writes but cannot infer intent, so the state is read again after the lock is
 * held rather than trusted from the screen that asked.
 */
async function claimBox(
  tx: Parameters<Parameters<typeof auditedTransaction>[1]>[0],
  boxId: string,
): Promise<{ label: string; isPacked: boolean }> {
  await tx.$queryRaw`SELECT id FROM "Box" WHERE id = ${boxId} FOR UPDATE`;

  const box = await tx.box.findUnique({
    where: { id: boxId },
    select: { label: true, isPacked: true, collectedAt: true },
  });

  if (!box) throw new ServiceError("NOT_FOUND", "That box no longer exists.");
  if (box.collectedAt) {
    throw new ServiceError(
      "INVALID_STATE",
      `Box ${box.label} has already been handed over. Its packing can no longer change.`,
    );
  }

  return { label: box.label, isPacked: box.isPacked };
}
