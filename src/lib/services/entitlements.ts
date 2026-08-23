import { db } from "@/lib/db";
import { fromDbDate, type IsoDate } from "@/lib/dates";
import { visibleGenders } from "@/lib/capabilities";
import { requireCapability } from "@/lib/service";

/**
 * What a person is due, across every event at once.
 *
 * THE ONE QUERY THE DESK EXISTS FOR. A volunteer types a SID and must see
 * everything that person can collect without asking them a single question —
 * because most of them do not know what they are supposed to pick up.
 *
 * Two shapes come back, and they are deliberately not unified:
 *
 *   - a BOX is an allocation. Props for a group, packed ahead, collected as one
 *     unit by the lead it belongs to.
 *   - a COSTUME is allocated to the person. The BAG is only storage — it tells
 *     the volunteer where to find it, owns nothing and is never handed over.
 *
 * ANYTHING ALREADY COLLECTED IS GONE FROM HERE, filtered in the query rather
 * than dimmed on the screen. A desk list is a list of things to do: a row that
 * cannot be actioned is a row somebody still has to read, decide about and
 * ignore, on every single lookup, while a queue waits. Once the last box and
 * costume for an event have gone out the event itself drops off, and a person
 * who has collected everything reads as having nothing left — which is the
 * truth. History lives in the transaction, not on the collection screen.
 *
 * NOTHING HERE FILTERS BY DATE. People collect days early, on the day, or late.
 * The event date orders the result and sets the return deadline; it must never
 * decide whether an entitlement is visible, or somebody arriving on the wrong
 * day is told they are owed nothing.
 */

export interface DueCostume {
  allocationId: string;
  itemId: string;
  code: string;
  name: string;
  /** Every bag holding this costume. More than one is normal. */
  bags: string[];
  available: number;
}

export interface DueBox {
  boxId: string;
  label: string;
  groupName: string | null;
  isPacked: boolean;
  lines: Array<{ itemId: string; code: string; name: string; plannedQty: number; available: number }>;
}

export interface DueForEvent {
  eventId: string;
  eventCode: string;
  eventName: string;
  /** Also the return-by date — everything comes back at the end of the day. */
  date: IsoDate;
  boxes: DueBox[];
  costumes: DueCostume[];
}

export interface Entitlements {
  person: { id: string; sid: string; firstName: string; surname: string; gender: string };
  events: DueForEvent[];
  /** True when there is nothing LEFT to collect — a normal case. */
  isEmpty: boolean;
  /**
   * Empty because they have already been served, rather than because nothing
   * was ever theirs.
   *
   * The desk has to tell these apart. "Nothing is allocated to you" said to
   * somebody who collected an hour ago reads as the system having lost their
   * box, and the volunteer starts hunting for a fault that is not there.
   */
  alreadyCollected: boolean;
}

export async function getEntitlements(sid: string): Promise<Entitlements | null> {
  const actor = await requireCapability("desk.checkout");

  /**
   * Gender scope is applied in the QUERY, not after it. A person outside the
   * caller's scope must be indistinguishable from one who does not exist —
   * "exists but not yours" leaks which list somebody is on.
   */
  const person = await db.person.findFirst({
    where: { sid: sid.trim(), gender: { in: visibleGenders(actor.genderScope) } },
    select: { id: true, sid: true, firstName: true, surname: true, gender: true },
  });
  if (!person) return null;

  const [events, boxes, allocations, collectedCount] = await Promise.all([
    db.event.findMany({
      where: { isActive: true },
      orderBy: [{ date: "asc" }, { sortOrder: "asc" }],
      select: { id: true, code: true, name: true, date: true },
    }),
    db.box.findMany({
      where: { leadPersonId: person.id, event: { isActive: true }, collectedAt: null },
      select: {
        id: true,
        eventId: true,
        label: true,
        groupName: true,
        isPacked: true,
        items: {
          select: { plannedQty: true, item: { select: { id: true, code: true, name: true } } },
        },
      },
    }),
    db.costumeAllocation.findMany({
      where: { personId: person.id, event: { isActive: true }, collectedAt: null },
      select: { id: true, eventId: true, item: { select: { id: true, code: true, name: true } } },
    }),
    // Only ever used to choose the wording when there is nothing left.
    db.box
      .count({ where: { leadPersonId: person.id, collectedAt: { not: null } } })
      .then(async (boxes) =>
        boxes +
        (await db.costumeAllocation.count({
          where: { personId: person.id, collectedAt: { not: null } },
        })),
      ),
  ]);

  // Where each allocated costume physically lives. One costume may sit in
  // several bags, and the desk is shown all of them.
  const itemIds = [
    ...new Set([
      ...allocations.map((a) => a.item.id),
      ...boxes.flatMap((b) => b.items.map((i) => i.item.id)),
    ]),
  ];
  const costumeIds = [...new Set(allocations.map((a) => a.item.id))];
  const [bagRows, stock] = await Promise.all([
    costumeIds.length
      ? db.bagItem.findMany({
          where: { itemId: { in: costumeIds } },
          select: { itemId: true, bag: { select: { label: true } } },
        })
      : Promise.resolve([]),
    itemIds.length ? availableByItem(itemIds) : Promise.resolve(new Map<string, number>()),
  ]);

  const bagsByItem = new Map<string, string[]>();
  for (const row of bagRows) {
    const list = bagsByItem.get(row.itemId) ?? [];
    list.push(row.bag.label);
    bagsByItem.set(row.itemId, list);
  }

  const byEvent: DueForEvent[] = events.map((event) => ({
    eventId: event.id,
    eventCode: event.code,
    eventName: event.name,
    date: fromDbDate(event.date),
    boxes: boxes
      .filter((box) => box.eventId === event.id)
      .map((box) => ({
        boxId: box.id,
        label: box.label,
        groupName: box.groupName,
        isPacked: box.isPacked,
        lines: box.items.map((line) => ({
          itemId: line.item.id,
          code: line.item.code,
          name: line.item.name,
          plannedQty: line.plannedQty,
          available: stock.get(line.item.id) ?? 0,
        })),
      })),
    costumes: allocations
      .filter((a) => a.eventId === event.id)
      .map((a) => ({
        allocationId: a.id,
        itemId: a.item.id,
        code: a.item.code,
        name: a.item.name,
        bags: (bagsByItem.get(a.item.id) ?? []).sort(),
        available: stock.get(a.item.id) ?? 0,
      })),
  }));

  // An event the person has nothing for is dropped, not shown empty — a screen
  // full of "nothing here" is a screen nobody reads.
  const events_ = byEvent.filter((e) => e.boxes.length > 0 || e.costumes.length > 0);

  const isEmpty = events_.length === 0;
  return { person, events: events_, isEmpty, alreadyCollected: isEmpty && collectedCount > 0 };
}

/** Availability for display only. The desk re-checks under a lock at confirm. */
async function availableByItem(itemIds: string[]): Promise<Map<string, number>> {
  const rows = await db.$queryRaw<Array<{ itemId: string; available: number }>>`
    SELECT i.id AS "itemId",
           (i."totalQty" - i."damagedQty" - i."lostQty"
             - COALESCE(SUM(cl.qty - cl."verifiedReturnedQty"), 0))::int AS "available"
    FROM "Item" i
    LEFT JOIN "CheckoutLine" cl ON cl."itemId" = i.id
    LEFT JOIN "CheckoutTransaction" ct ON ct.id = cl."transactionId"
      AND ct.status IN ('AWAITING_HANDOVER', 'COMPLETED')
    WHERE i.id = ANY(${itemIds}::text[])
    GROUP BY i.id, i."totalQty", i."damagedQty", i."lostQty"
  `;
  return new Map(rows.map((r) => [r.itemId, r.available]));
}

export interface WhereToFind {
  /** Box labels holding this item for this person. Props. */
  boxes: string[];
  /** Bag labels holding this item. Costumes. */
  bags: string[];
}

/**
 * Where to physically find each item — THE navigation system.
 *
 * There are no shelf locations any more. A volunteer finds a prop by its box
 * and a costume by its bag, and nothing else tells them where anything is. So
 * this has to appear on every surface that names an item, all the way through
 * to the pick-list somebody walks around holding — a line without it is a line
 * they cannot act on.
 *
 * Boxes are filtered to the person, because a box belongs to the lead it was
 * allocated to. Bags are not: a bag belongs to nobody and is pure storage.
 *
 * NARROW TO THE EVENT whenever the caller knows it. A lead who runs a group on
 * both days owns a box on both days, and the same prop sits in each — so an
 * unscoped lookup answers "Box 12 · Box 20" for a collection that only concerns
 * Box 12, and sends the volunteer to a shelf they have no business opening.
 */
export async function whereToFind(
  personId: string,
  itemIds: readonly string[],
  eventId?: string | null,
): Promise<Map<string, WhereToFind>> {
  const ids = [...new Set(itemIds)];
  if (ids.length === 0) return new Map();

  const [boxRows, bagRows] = await Promise.all([
    db.boxItem.findMany({
      where: {
        itemId: { in: ids },
        box: { leadPersonId: personId, ...(eventId ? { eventId } : {}) },
      },
      select: { itemId: true, box: { select: { label: true } } },
    }),
    db.bagItem.findMany({
      where: { itemId: { in: ids } },
      select: { itemId: true, bag: { select: { label: true } } },
    }),
  ]);

  const out = new Map<string, WhereToFind>();
  const at = (id: string) => {
    const existing = out.get(id);
    if (existing) return existing;
    const fresh: WhereToFind = { boxes: [], bags: [] };
    out.set(id, fresh);
    return fresh;
  };
  for (const row of boxRows) at(row.itemId).boxes.push(row.box.label);
  for (const row of bagRows) at(row.itemId).bags.push(row.bag.label);
  for (const value of out.values()) {
    value.boxes.sort();
    value.bags.sort();
  }
  return out;
}

/** Bags holding each item. No person filter — a bag belongs to nobody. */
export async function bagsForItems(itemIds: readonly string[]): Promise<Map<string, string[]>> {
  const ids = [...new Set(itemIds)];
  if (ids.length === 0) return new Map();

  const rows = await db.bagItem.findMany({
    where: { itemId: { in: ids } },
    select: { itemId: true, bag: { select: { label: true } } },
  });

  const out = new Map<string, string[]>();
  for (const row of rows) out.set(row.itemId, [...(out.get(row.itemId) ?? []), row.bag.label]);
  for (const [, labels] of out) labels.sort();
  return out;
}

/**
 * Every box and bag holding each item, with no person in the picture.
 *
 * The catalogue view of "where is it". `whereToFind` answers for ONE person
 * mid-collection and narrows boxes to theirs; this answers for somebody looking
 * an item up cold, who wants every place it currently sits. Replaces the rack
 * and row columns, which no longer describe anywhere.
 */
export async function placesForItems(
  itemIds: readonly string[],
): Promise<Map<string, WhereToFind>> {
  const ids = [...new Set(itemIds)];
  if (ids.length === 0) return new Map();

  const [boxRows, bagRows] = await Promise.all([
    db.boxItem.findMany({
      where: { itemId: { in: ids } },
      select: { itemId: true, box: { select: { label: true } } },
    }),
    db.bagItem.findMany({
      where: { itemId: { in: ids } },
      select: { itemId: true, bag: { select: { label: true } } },
    }),
  ]);

  const out = new Map<string, WhereToFind>();
  const at = (id: string) => {
    const existing = out.get(id);
    if (existing) return existing;
    const fresh: WhereToFind = { boxes: [], bags: [] };
    out.set(id, fresh);
    return fresh;
  };
  for (const row of boxRows) at(row.itemId).boxes.push(row.box.label);
  for (const row of bagRows) at(row.itemId).bags.push(row.bag.label);
  for (const value of out.values()) {
    value.boxes.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    value.bags.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }
  return out;
}
