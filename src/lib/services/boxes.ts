import { z } from "zod";

import type { Prisma } from "@/generated/prisma/client";

import { db } from "@/lib/db";
import { fromDbDate, type IsoDate } from "@/lib/dates";
import { ServiceError } from "@/lib/errors";
import { requireCapability } from "@/lib/service";
import { auditedTransaction } from "@/lib/tx";

/**
 * Boxes, one at a time.
 *
 * The paste in `allocations.ts` is for a spreadsheet — forty groups re-cut at
 * once. This is for the other half of the job, which is most of it: "Box 3's
 * contents changed", "the lead is different", "add a kalash". A round trip
 * through a spreadsheet for one row is slow, and worse than slow — the paste
 * REPLACES the contents of every box it touches, so editing one row by pasting
 * risks rewriting thirty others from a stale sheet.
 *
 * Two guards run on every write, and both exist because the alternative is a
 * record that disagrees with reality:
 *
 *   A COLLECTED BOX IS UNTOUCHABLE. It is out of the building, in somebody's
 *   arms. Rewriting what it contains cannot change what they are carrying; it
 *   can only make the return wrong.
 *
 *   A BOX WITH HISTORY IS NEVER DELETED. If any check-out line points at it —
 *   even a cancelled one — deleting it orphans the record that explains what
 *   happened, and deleted rows cannot be audited.
 *
 * EDITING RESETS PACKING. The plan changed, so the count is stale and the box
 * goes back into the queue to be re-counted. Same reasoning as a re-paste.
 */

export interface BoxContentLine {
  boxItemId: string;
  itemId: string;
  code: string;
  name: string;
  plannedQty: number;
  packedQty: number | null;
  /** Stock, so an over-allocated box is visible at the point of editing it. */
  totalQty: number;
}

export interface BoxDetail {
  boxId: string;
  label: string;
  groupName: string | null;
  eventId: string;
  eventName: string;
  eventDate: IsoDate;
  leadPersonId: string;
  leadSid: string;
  leadName: string;
  isPacked: boolean;
  isCollected: boolean;
  collectedAt: Date | null;
  /** Why this box cannot be deleted, or null when it can. */
  deleteBlockedBecause: string | null;
  lines: BoxContentLine[];
  plannedUnits: number;
}

export interface BoxRow {
  boxId: string;
  label: string;
  groupName: string | null;
  eventId: string;
  eventName: string;
  leadSid: string;
  leadName: string;
  itemCount: number;
  plannedUnits: number;
  isPacked: boolean;
  isCollected: boolean;
  /**
   * The lead's number, for chasing a box nobody has come for. Null is a real
   * answer and the screen says so — a lead with no number cannot be followed
   * up at all, which is worth seeing on a call list.
   */
  leadPhone: string | null;
}

export interface BoxListFilters {
  eventId?: string;
  state?: "all" | "unpacked" | "packed" | "collected";
  search?: string;
}

export interface BoxList {
  events: Array<{ id: string; name: string; date: IsoDate }>;
  rows: BoxRow[];
  total: number;
}

export async function listBoxes(filters: BoxListFilters = {}): Promise<BoxList> {
  await requireCapability("item.manage");

  const state = filters.state ?? "all";
  const search = filters.search?.trim() ?? "";

  const where = {
    ...(filters.eventId ? { eventId: filters.eventId } : {}),
    ...(state === "collected"
      ? { collectedAt: { not: null } }
      : state === "packed"
        ? { collectedAt: null, isPacked: true }
        : state === "unpacked"
          ? { collectedAt: null, isPacked: false }
          : {}),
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
  };

  const [events, boxes, total] = await Promise.all([
    db.event.findMany({
      orderBy: [{ date: "asc" }, { sortOrder: "asc" }],
      select: { id: true, name: true, date: true },
    }),
    db.box.findMany({
      where,
      orderBy: [{ event: { date: "asc" } }, { label: "asc" }],
      select: {
        id: true,
        label: true,
        groupName: true,
        eventId: true,
        isPacked: true,
        collectedAt: true,
        event: { select: { name: true } },
        leadPerson: {
        select: {
          sid: true, firstName: true, surname: true,
          contact: { select: { phone: true } },
        },
      },
        items: { select: { plannedQty: true } },
      },
    }),
    db.box.count(),
  ]);

  return {
    events: events.map((e) => ({ id: e.id, name: e.name, date: fromDbDate(e.date) })),
    rows: boxes.map((box) => ({
      boxId: box.id,
      label: box.label,
      groupName: box.groupName,
      eventId: box.eventId,
      eventName: box.event.name,
      leadSid: box.leadPerson.sid,
      leadName: `${box.leadPerson.firstName} ${box.leadPerson.surname}`.trim(),
      itemCount: box.items.length,
      plannedUnits: box.items.reduce((sum, i) => sum + i.plannedQty, 0),
      isPacked: box.isPacked,
      isCollected: box.collectedAt !== null,
      leadPhone: box.leadPerson.contact?.phone ?? null,
    })),
    total,
  };
}

export async function getBox(boxId: string): Promise<BoxDetail | null> {
  await requireCapability("item.manage");

  const box = await db.box.findUnique({
    where: { id: boxId },
    select: {
      id: true,
      label: true,
      groupName: true,
      eventId: true,
      isPacked: true,
      collectedAt: true,
      event: { select: { name: true, date: true } },
      leadPerson: { select: { id: true, sid: true, firstName: true, surname: true } },
      items: {
        orderBy: { item: { code: "asc" } },
        select: {
          id: true,
          plannedQty: true,
          packedQty: true,
          item: { select: { id: true, code: true, name: true, totalQty: true } },
        },
      },
      _count: { select: { lines: true } },
    },
  });

  if (!box) return null;

  return {
    boxId: box.id,
    label: box.label,
    groupName: box.groupName,
    eventId: box.eventId,
    eventName: box.event.name,
    eventDate: fromDbDate(box.event.date),
    leadPersonId: box.leadPerson.id,
    leadSid: box.leadPerson.sid,
    leadName: `${box.leadPerson.firstName} ${box.leadPerson.surname}`.trim(),
    isPacked: box.isPacked,
    isCollected: box.collectedAt !== null,
    collectedAt: box.collectedAt,
    deleteBlockedBecause: deleteBlocker(box.collectedAt !== null, box._count.lines),
    lines: box.items.map((line) => ({
      boxItemId: line.id,
      itemId: line.item.id,
      code: line.item.code,
      name: line.item.name,
      plannedQty: line.plannedQty,
      packedQty: line.packedQty,
      totalQty: line.item.totalQty,
    })),
    plannedUnits: box.items.reduce((sum, i) => sum + i.plannedQty, 0),
  };
}

function deleteBlocker(isCollected: boolean, checkoutLines: number): string | null {
  if (isCollected) return "It has already been handed over.";
  if (checkoutLines > 0) {
    return "It has been part of a check-out, and that record has to keep pointing somewhere.";
  }
  return null;
}

const labelSchema = z
  .string()
  .trim()
  .min(1, "A box needs a label.")
  .max(40, "That label is too long.");

const createSchema = z.object({
  eventId: z.string().min(1),
  label: labelSchema,
  leadSid: z.string().trim().min(1, "Which SID leads this group?"),
  groupName: z.string().trim().max(120).optional(),
});

export async function createBox(input: z.input<typeof createSchema>): Promise<{ boxId: string }> {
  const actor = await requireCapability("item.manage");
  const data = createSchema.parse(input);

  const [event, lead] = await Promise.all([
    db.event.findUnique({ where: { id: data.eventId }, select: { id: true, name: true } }),
    db.person.findUnique({ where: { sid: data.leadSid }, select: { id: true } }),
  ]);

  if (!event) throw new ServiceError("NOT_FOUND", "That day does not exist.");
  if (!lead) {
    throw new ServiceError(
      "NOT_FOUND",
      `SID ${data.leadSid} is not in the directory. Issue a temporary ID from the desk first.`,
    );
  }

  const clash = await db.box.findUnique({
    where: { eventId_label: { eventId: data.eventId, label: data.label } },
    select: { id: true },
  });
  if (clash) {
    throw new ServiceError(
      "CONFLICT",
      `${event.name} already has a Box ${data.label}. Labels repeat across days, not within one.`,
    );
  }

  return auditedTransaction(actor, async (tx) => {
    const box = await tx.box.create({
      data: {
        eventId: data.eventId,
        label: data.label,
        leadPersonId: lead.id,
        groupName: data.groupName || null,
      },
      select: { id: true },
    });

    return {
      result: { boxId: box.id },
      audit: allocationAudit(
        box.id,
        `Box ${data.label} created for ${event.name}, led by SID ${data.leadSid}`,
        { label: data.label, event: event.name, leadSid: data.leadSid },
      ),
    };
  });
}

const updateSchema = z.object({
  boxId: z.string().min(1),
  label: labelSchema,
  leadSid: z.string().trim().min(1, "Which SID leads this group?"),
  groupName: z.string().trim().max(120).optional(),
});

/** Change a box's label, lead or group. Contents are edited separately. */
export async function updateBox(input: z.input<typeof updateSchema>): Promise<void> {
  const actor = await requireCapability("item.manage");
  const data = updateSchema.parse(input);

  const lead = await db.person.findUnique({
    where: { sid: data.leadSid },
    select: { id: true, firstName: true, surname: true },
  });
  if (!lead) {
    throw new ServiceError("NOT_FOUND", `SID ${data.leadSid} is not in the directory.`);
  }

  await auditedTransaction(actor, async (tx) => {
    const box = await claimEditable(tx, data.boxId);

    if (data.label !== box.label) {
      const clash = await tx.box.findUnique({
        where: { eventId_label: { eventId: box.eventId, label: data.label } },
        select: { id: true },
      });
      if (clash) {
        throw new ServiceError("CONFLICT", `That day already has a Box ${data.label}.`);
      }
    }

    await tx.box.update({
      where: { id: data.boxId },
      data: {
        label: data.label,
        leadPersonId: lead.id,
        groupName: data.groupName || null,
      },
    });

    return {
      result: undefined,
      audit: allocationAudit(
        data.boxId,
        `Box ${box.label} updated: label ${data.label}, lead SID ${data.leadSid}`,
        { was: box.label, label: data.label, leadSid: data.leadSid },
      ),
    };
  });
}

const contentSchema = z.object({
  boxId: z.string().min(1),
  itemId: z.string().min(1),
  /** Zero removes the line — the same gesture as clearing a quantity to nothing. */
  plannedQty: z.number().int().min(0).max(100_000),
});

/**
 * Add, change or remove one line of a box's contents.
 *
 * A quantity of zero removes the line rather than storing a zero, because a box
 * "containing none of something" is a row every reader has to decide about and
 * ignore — on the desk, on the packing screen and on the fetch list.
 */
export async function setBoxContent(input: z.input<typeof contentSchema>): Promise<void> {
  const actor = await requireCapability("item.manage");
  const data = contentSchema.parse(input);

  const item = await db.item.findUnique({
    where: { id: data.itemId },
    select: { id: true, code: true, name: true, type: true },
  });
  if (!item) throw new ServiceError("NOT_FOUND", "That item is not in the catalogue.");
  if (item.type !== "PROP") {
    throw new ServiceError(
      "VALIDATION_FAILED",
      `${item.code} is a costume. Boxes hold props; costumes are allocated per person.`,
    );
  }

  await auditedTransaction(actor, async (tx) => {
    const box = await claimEditable(tx, data.boxId);

    if (data.plannedQty === 0) {
      await tx.boxItem.deleteMany({ where: { boxId: data.boxId, itemId: data.itemId } });
    } else {
      await tx.boxItem.upsert({
        where: { boxId_itemId: { boxId: data.boxId, itemId: data.itemId } },
        create: { boxId: data.boxId, itemId: data.itemId, plannedQty: data.plannedQty },
        // The count is cleared with the change: whatever was counted was counted
        // against the old number.
        update: { plannedQty: data.plannedQty, packedQty: null },
      });
    }

    await resetPacking(tx, data.boxId, box.isPacked);

    return {
      result: undefined,
      audit: allocationAudit(
        data.boxId,
        data.plannedQty === 0
          ? `Box ${box.label}: ${item.code} removed`
          : `Box ${box.label}: ${item.code} set to ${data.plannedQty}`,
        { label: box.label, item: item.code, plannedQty: data.plannedQty },
      ),
    };
  });
}

export async function deleteBox(boxId: string): Promise<{ label: string }> {
  const actor = await requireCapability("item.manage");

  return auditedTransaction(actor, async (tx) => {
    const box = await claimEditable(tx, boxId);

    const lines = await tx.checkoutLine.count({ where: { boxId } });
    const blocker = deleteBlocker(false, lines);
    if (blocker) throw new ServiceError("INVALID_STATE", `Box ${box.label} cannot be deleted. ${blocker}`);

    const items = await tx.boxItem.count({ where: { boxId } });
    await tx.boxItem.deleteMany({ where: { boxId } });
    await tx.box.delete({ where: { id: boxId } });

    return {
      result: { label: box.label },
      audit: allocationAudit(
        boxId,
        `Box ${box.label} deleted, with ${items} line(s) of contents`,
        { label: box.label, lines: items, deleted: true },
      ),
    };
  });
}

/**
 * Lock a box, re-read it, and refuse if it has left the building.
 *
 * Invariant 10: matching on an id is not enough, and the lock alone does not
 * help — it serialises writes but cannot infer intent. Somebody editing a box
 * on a laptop while a desk hands the same box over is exactly the collision
 * this closes.
 */
async function claimEditable(
  tx: Parameters<Parameters<typeof auditedTransaction>[1]>[0],
  boxId: string,
): Promise<{ label: string; eventId: string; isPacked: boolean }> {
  await tx.$queryRaw`SELECT id FROM "Box" WHERE id = ${boxId} FOR UPDATE`;

  const box = await tx.box.findUnique({
    where: { id: boxId },
    select: { label: true, eventId: true, isPacked: true, collectedAt: true },
  });

  if (!box) throw new ServiceError("NOT_FOUND", "That box no longer exists.");
  if (box.collectedAt) {
    throw new ServiceError(
      "INVALID_STATE",
      `Box ${box.label} has already been handed over. Changing it now would only make the ` +
        "return wrong — the correction is a return, not an edit.",
    );
  }

  return { label: box.label, eventId: box.eventId, isPacked: box.isPacked };
}

/** The plan changed, so the count is stale. Back in the queue it goes. */
async function resetPacking(
  tx: Parameters<Parameters<typeof auditedTransaction>[1]>[0],
  boxId: string,
  wasPacked: boolean,
): Promise<void> {
  if (!wasPacked) return;
  await tx.box.update({
    where: { id: boxId },
    data: { isPacked: false, packedAt: null, packedByUserId: null },
  });
}

function allocationAudit(entityId: string, summary: string, data: Prisma.InputJsonObject) {
  return {
    action: "ALLOCATION_CHANGED" as const,
    entityType: "Box",
    entityId,
    summary,
    data,
  };
}
