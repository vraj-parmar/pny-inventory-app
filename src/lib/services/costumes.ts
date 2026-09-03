import { z } from "zod";

import type { Prisma } from "@/generated/prisma/client";

import { visibleGenders } from "@/lib/capabilities";
import { db } from "@/lib/db";
import { fromDbDate, type IsoDate } from "@/lib/dates";
import { ServiceError } from "@/lib/errors";
import { requireCapability } from "@/lib/service";
import { auditedTransaction } from "@/lib/tx";

/**
 * Costume allocations, one at a time.
 *
 * The owner's most frequent change, verbatim: "this person needs costume 1 and
 * not 2 for Parade Day". One person, one day, one garment — and until now the
 * only way to make it was to re-paste a spreadsheet.
 *
 * ONE COSTUME PER PERSON PER DAY, enforced by a unique key on (event, person).
 * So there is no list of allocations to manage per person: there is a slot,
 * which is empty, filled, or being changed. That is why this needs no detail
 * page — a row IS the whole record.
 *
 * THE BAG IS NOT PART OF IT. A bag says where a costume is stored and owns
 * nothing; it is shown here as a find-hint and is never allocated. Two bags
 * holding the same costume both answer "where is it", and either will do.
 *
 * A COLLECTED ALLOCATION IS UNTOUCHABLE, the same rule as a collected box: the
 * garment is on somebody, and changing the record cannot change that.
 */

export interface CostumeRow {
  allocationId: string;
  eventId: string;
  eventName: string;
  eventDate: IsoDate;
  personId: string;
  sid: string;
  personName: string;
  gender: string;
  itemId: string;
  code: string;
  name: string;
  /** Every bag holding it. More than one is normal, and any one will do. */
  bags: string[];
  isCollected: boolean;
  /**
   * For chasing somebody who has not collected. Null is a real answer and the
   * screen says so — a person with no number cannot be followed up at all,
   * which is worth seeing on a call list rather than discovering later.
   */
  phone: string | null;
}

export interface CostumeList {
  events: Array<{ id: string; name: string; date: IsoDate }>;
  rows: CostumeRow[];
  total: number;
}

/**
 * `state` mirrors `BoxListFilters.state` deliberately. Costumes had no
 * collected filter at all, so the one screen built for chasing people who have
 * not collected could not be narrowed to them. There is no packing concept for
 * a costume, so the three box states collapse to two here.
 */
export interface CostumeFilters {
  eventId?: string;
  state?: "all" | "collected" | "uncollected";
  search?: string;
}

export async function listCostumeAllocations(
  filters: CostumeFilters = {},
): Promise<CostumeList> {
  const actor = await requireCapability("item.manage");

  const search = filters.search?.trim() ?? "";

  const state = filters.state ?? "all";

  const where = {
    ...(filters.eventId ? { eventId: filters.eventId } : {}),
    ...(state === "collected"
      ? { collectedAt: { not: null } }
      : state === "uncollected"
        ? { collectedAt: null }
        : {}),
    /**
     * Gender scope applied in the QUERY, matching `setup/person/[sid]`, which
     * has always scoped its own lookup. This list did not: writes were scoped
     * and the per-person screen was, but the list returned everybody. That
     * mattered little when a row was a name and a costume. It matters now that
     * a row carries a contact number.
     *
     * Worth knowing: `item.manage` is declared unscoped (`"none"` in
     * `capabilities.ts`), and every ADMIN and OWNER in production today is
     * `BOTH`, so this filter currently changes nothing for anybody. It is here
     * for the day somebody creates a gender-scoped admin — at which point the
     * alternative is handing them every phone number for the other gender.
     */
    person: { gender: { in: visibleGenders(actor.genderScope) } },
    ...(search
      ? {
          OR: [
            { person: { sid: { contains: search, mode: "insensitive" as const } } },
            { person: { firstName: { contains: search, mode: "insensitive" as const } } },
            { person: { surname: { contains: search, mode: "insensitive" as const } } },
            { item: { code: { contains: search, mode: "insensitive" as const } } },
            { item: { name: { contains: search, mode: "insensitive" as const } } },
          ],
        }
      : {}),
  };

  const [events, rows, total] = await Promise.all([
    db.event.findMany({
      orderBy: [{ date: "asc" }, { sortOrder: "asc" }],
      select: { id: true, name: true, date: true },
    }),
    db.costumeAllocation.findMany({
      where,
      orderBy: [{ event: { date: "asc" } }, { person: { surname: "asc" } }],
      select: {
        id: true,
        eventId: true,
        collectedAt: true,
        event: { select: { name: true, date: true } },
        person: {
          select: {
            id: true, sid: true, firstName: true, surname: true, gender: true,
            contact: { select: { phone: true } },
          },
        },
        item: { select: { id: true, code: true, name: true } },
      },
    }),
    // The UNFILTERED grand total, so the screen can say "12 of 157".
    db.costumeAllocation.count(),
  ]);

  const bags = await bagsForItems(rows.map((r) => r.item.id));

  return {
    events: events.map((e) => ({ id: e.id, name: e.name, date: fromDbDate(e.date) })),
    rows: rows.map((row) => ({
      allocationId: row.id,
      eventId: row.eventId,
      eventName: row.event.name,
      eventDate: fromDbDate(row.event.date),
      personId: row.person.id,
      sid: row.person.sid,
      personName: `${row.person.firstName} ${row.person.surname}`.trim(),
      gender: row.person.gender,
      itemId: row.item.id,
      code: row.item.code,
      name: row.item.name,
      bags: bags.get(row.item.id) ?? [],
      isCollected: row.collectedAt !== null,
      phone: row.person.contact?.phone ?? null,
    })),
    total,
  };
}

/** Which bags hold each costume. Storage only — a bag allocates nothing. */
async function bagsForItems(itemIds: string[]): Promise<Map<string, string[]>> {
  if (itemIds.length === 0) return new Map();

  const placements = await db.bagItem.findMany({
    where: { itemId: { in: [...new Set(itemIds)] } },
    orderBy: { bag: { label: "asc" } },
    select: { itemId: true, bag: { select: { label: true } } },
  });

  const result = new Map<string, string[]>();
  for (const placement of placements) {
    const list = result.get(placement.itemId) ?? [];
    list.push(placement.bag.label);
    result.set(placement.itemId, list);
  }
  return result;
}

const allocateSchema = z.object({
  eventId: z.string().min(1),
  sid: z.string().trim().min(1, "Which SID is this for?"),
  itemCode: z.string().trim().min(1, "Which costume?"),
});

/**
 * Give somebody a costume for a day, or change the one they have.
 *
 * An upsert rather than a create, because "allocate" and "change" are the same
 * gesture against a slot that holds at most one thing. Asking an admin to
 * delete-then-add to swap a garment is two chances to leave somebody with
 * nothing.
 */
export async function allocateCostume(
  input: z.input<typeof allocateSchema>,
): Promise<{ allocationId: string; changed: boolean }> {
  const actor = await requireCapability("item.manage");
  const data = allocateSchema.parse(input);

  const [event, person, item] = await Promise.all([
    db.event.findUnique({ where: { id: data.eventId }, select: { id: true, name: true } }),
    db.person.findUnique({
      where: { sid: data.sid },
      select: { id: true, gender: true, firstName: true, surname: true },
    }),
    db.item.findUnique({
      where: { code: data.itemCode },
      select: { id: true, code: true, name: true, type: true, isActive: true },
    }),
  ]);

  if (!event) throw new ServiceError("NOT_FOUND", "That day does not exist.");

  /**
   * Not found and out-of-scope give the IDENTICAL answer (invariant 17).
   *
   * They are checked together and phrased once on purpose. Two separate checks
   * drift into two different messages, and the difference between them is
   * exactly the leak: "exists but not yours" tells a gents-scoped admin that a
   * SID is on the ladies list.
   */
  if (!person || !inScope(actor, person.gender)) {
    throw new ServiceError("NOT_FOUND", notInDirectory(data.sid));
  }

  if (!item) throw new ServiceError("NOT_FOUND", `No item has the code ${data.itemCode}.`);
  if (item.type !== "COSTUME") {
    throw new ServiceError(
      "VALIDATION_FAILED",
      `${item.code} is a prop. Props go in a box for the group; costumes are per person.`,
    );
  }
  if (!item.isActive) {
    throw new ServiceError("VALIDATION_FAILED", `${item.code} is no longer in use.`);
  }

  /**
   * ADDS a piece. It does not replace one.
   *
   * This used to upsert on (event, person) — give somebody a second costume for
   * a day and it silently swapped their first. That was right while a person
   * wore one garment, and wrong the moment an outfit turned out to be a costume
   * plus its jewellery plus a headpiece. Swapping is now its own operation,
   * `changeCostumeAllocation`, which names the row it is changing.
   *
   * Giving somebody the SAME piece twice is still a no-op rather than an error,
   * so re-running an import or double-tapping the button changes nothing.
   */
  return auditedTransaction<{ allocationId: string; changed: boolean }>(actor, async (tx) => {
    // Lock every piece this person holds for the day, not just the matching
    // one: two desks adding different pieces at once must still serialise, or
    // the "already collected" check below reads a world that is changing.
    await tx.$queryRaw`
      SELECT id FROM "CostumeAllocation"
      WHERE "eventId" = ${data.eventId} AND "personId" = ${person.id}
      FOR UPDATE`;

    const held = await tx.costumeAllocation.findMany({
      where: { eventId: data.eventId, personId: person.id },
      select: { id: true, itemId: true, collectedAt: true, item: { select: { code: true } } },
    });

    const same = held.find((a) => a.itemId === item.id);
    if (same) {
      // Already theirs. Say so rather than failing — an import re-run is not a
      // mistake, and neither is a second tap.
      return {
        result: { allocationId: same.id, changed: false },
        audit: allocationAudit(
          same.id,
          `Costume for SID ${data.sid} on ${event.name} confirmed unchanged as ${item.code}`,
          { sid: data.sid, event: event.name, item: item.code, changed: false },
        ),
      };
    }

    const row = await tx.costumeAllocation.create({
      data: { eventId: data.eventId, personId: person.id, itemId: item.id },
      select: { id: true },
    });

    return {
      result: { allocationId: row.id, changed: true },
      audit: allocationAudit(
        row.id,
        `Costume ${item.code} allocated to SID ${data.sid} for ${event.name}` +
          (held.length > 0 ? ` (now holding ${held.length + 1} pieces)` : ""),
        {
          sid: data.sid,
          event: event.name,
          item: item.code,
          ...(held.length > 0 ? { alsoHolding: held.map((a) => a.item.code) } : {}),
        },
      ),
    };
  });
}

/**
 * Swap ONE allocation for a different costume.
 *
 * Separate from `allocateCostume` because "give them this" and "make this one
 * that instead" stopped being the same sentence once a person could hold three
 * pieces. The allocation id says which piece is being changed; without it, a
 * woman in a Rajasthani outfit who needs different jewellery is ambiguous.
 *
 * A collected piece is not editable — it is on the person, and the correction
 * is a return.
 */
export async function changeCostumeAllocation(
  allocationId: string,
  itemCode: string,
): Promise<{ allocationId: string; changed: boolean }> {
  const actor = await requireCapability("item.manage");

  const item = await db.item.findUnique({
    where: { code: itemCode.trim().toUpperCase() },
    select: { id: true, code: true, type: true, isActive: true },
  });
  if (!item) throw new ServiceError("NOT_FOUND", `No item has the code ${itemCode}.`);
  if (item.type !== "COSTUME") {
    throw new ServiceError(
      "VALIDATION_FAILED",
      `${item.code} is a prop. Props go in a box for the group; costumes are per person.`,
    );
  }
  if (!item.isActive) {
    throw new ServiceError("VALIDATION_FAILED", `${item.code} is no longer in use.`);
  }

  return auditedTransaction<{ allocationId: string; changed: boolean }>(actor, async (tx) => {
    // Lock the row whose state is changing, then re-read it inside the
    // transaction: an id alone cannot say whether another desk has since
    // handed it over.
    await tx.$queryRaw`SELECT id FROM "CostumeAllocation" WHERE id = ${allocationId} FOR UPDATE`;

    const current = await tx.costumeAllocation.findUnique({
      where: { id: allocationId },
      select: {
        id: true, itemId: true, collectedAt: true, eventId: true, personId: true,
        item: { select: { code: true } },
        event: { select: { name: true } },
        person: { select: { sid: true, gender: true } },
      },
    });
    if (!current) throw new ServiceError("NOT_FOUND", "That allocation no longer exists.");
    if (!inScope(actor, current.person.gender)) {
      throw new ServiceError("NOT_FOUND", "That allocation no longer exists.");
    }

    if (current.collectedAt) {
      throw new ServiceError(
        "INVALID_STATE",
        `SID ${current.person.sid} has already collected ${current.item.code} for ` +
          `${current.event.name}. The correction is a return, not an edit.`,
      );
    }

    if (current.itemId === item.id) {
      return {
        result: { allocationId: current.id, changed: false },
        audit: allocationAudit(
          current.id,
          `Costume for SID ${current.person.sid} on ${current.event.name} confirmed unchanged as ${item.code}`,
          { sid: current.person.sid, event: current.event.name, item: item.code, changed: false },
        ),
      };
    }

    // Would this duplicate a piece they already hold? The unique key would
    // refuse it; saying why is more use than a constraint violation.
    const clash = await tx.costumeAllocation.findFirst({
      where: {
        eventId: current.eventId,
        personId: current.personId,
        itemId: item.id,
        id: { not: allocationId },
      },
      select: { id: true },
    });
    if (clash) {
      throw new ServiceError(
        "VALIDATION_FAILED",
        `SID ${current.person.sid} already has ${item.code} for ${current.event.name}.`,
      );
    }

    await tx.costumeAllocation.update({
      where: { id: allocationId },
      data: { itemId: item.id },
    });

    return {
      result: { allocationId: current.id, changed: true },
      audit: allocationAudit(
        current.id,
        `Costume for SID ${current.person.sid} on ${current.event.name} changed from ` +
          `${current.item.code} to ${item.code}`,
        {
          sid: current.person.sid,
          event: current.event.name,
          item: item.code,
          was: current.item.code,
        },
      ),
    };
  });
}

export async function removeCostumeAllocation(
  allocationId: string,
): Promise<{ sid: string; code: string }> {
  const actor = await requireCapability("item.manage");

  return auditedTransaction(actor, async (tx) => {
    await tx.$queryRaw`SELECT id FROM "CostumeAllocation" WHERE id = ${allocationId} FOR UPDATE`;

    const row = await tx.costumeAllocation.findUnique({
      where: { id: allocationId },
      select: {
        id: true,
        collectedAt: true,
        person: { select: { sid: true, gender: true } },
        item: { select: { code: true } },
        event: { select: { name: true } },
      },
    });

    // Same rule as above: an out-of-scope allocation is indistinguishable from
    // one that was never there.
    if (!row || !inScope(actor, row.person.gender)) {
      throw new ServiceError("NOT_FOUND", "That allocation no longer exists.");
    }

    if (row.collectedAt) {
      throw new ServiceError(
        "INVALID_STATE",
        `SID ${row.person.sid} has already collected ${row.item.code}. The correction is a return.`,
      );
    }

    await tx.costumeAllocation.delete({ where: { id: allocationId } });

    /**
     * A hard delete, and it is safe here precisely because the audit row below
     * is written in the same transaction: what was removed survives in a record
     * that outlives it. Nothing else points at an uncollected allocation.
     */
    return {
      result: { sid: row.person.sid, code: row.item.code },
      audit: allocationAudit(
        allocationId,
        `Costume ${row.item.code} removed from SID ${row.person.sid} for ${row.event.name}`,
        { sid: row.person.sid, event: row.event.name, item: row.item.code, removed: true },
      ),
    };
  });
}

function inScope(actor: { genderScope: string }, subjectGender: string): boolean {
  return actor.genderScope === "BOTH" || actor.genderScope === subjectGender;
}

/**
 * The single phrasing for "no such person", used by every path that could
 * reveal one.
 *
 * It lives in one function so that a not-found answer and an out-of-scope
 * answer cannot drift apart. They drifted once already, during this change, and
 * the difference between the two strings is the entire leak.
 */
function notInDirectory(sid: string): string {
  return `SID ${sid} is not in the directory. Issue a temporary ID from the desk first.`;
}

function allocationAudit(entityId: string, summary: string, data: Prisma.InputJsonObject) {
  return {
    action: "ALLOCATION_CHANGED" as const,
    entityType: "CostumeAllocation",
    entityId,
    summary,
    data,
  };
}
