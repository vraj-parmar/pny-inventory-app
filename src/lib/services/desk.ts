import { db } from "@/lib/db";
import { fromDbDate, type IsoDate } from "@/lib/dates";
import { issuableLines, issuableQty, shortfall } from "@/lib/boxes";
import { visibleGenders } from "@/lib/capabilities";
import { quantitiesForItems } from "@/lib/quantities";
import { requireCapability } from "@/lib/service";

/**
 * Everything the desk needs about one person, in one read.
 *
 * THE QUERY THE APP EXISTS FOR. A volunteer types a SID and must see, without
 * asking a single question, both halves of the situation: what this person has
 * come to collect and what they are still holding. Most people do not know
 * which they are — plenty are doing both.
 *
 * Two shapes come back and they are deliberately not unified:
 *
 *   - a BOX is an allocation. Props for a group, packed ahead, handed over as
 *     one object by the lead it belongs to.
 *   - a COSTUME is allocated to the person. The BAG is only storage: it says
 *     where to find the thing, owns nothing, and is never handed over.
 *
 * ANYTHING ALREADY COLLECTED IS FILTERED OUT IN THE QUERY, not dimmed on the
 * screen. This is a to-do list; a row that cannot be actioned is one every
 * volunteer reads, decides about and ignores, on every lookup, with a queue
 * waiting. An event whose last box has gone disappears with it.
 *
 * NOTHING FILTERS BY DATE. People collect days early, on the day, or late. The
 * event date orders the result and sets the return deadline; it must never
 * decide whether an entitlement is visible, or somebody arriving on the wrong
 * day is told they are owed nothing.
 */

export interface DueLine {
  itemId: string;
  code: string;
  name: string;
  /**
   * What to hand over. The PACKED count once somebody has counted the box, the
   * plan until then — see `issuableQty` in `src/lib/boxes.ts`.
   */
  qty: number;
  /** What the sheet said. Kept beside `qty` purely to show a shortfall. */
  plannedQty: number;
  /** `plannedQty - qty` on a packed box, else 0. Never invented for a box
   *  nobody has opened. */
  shortfall: number;
  available: number;
}

export interface DueBox {
  boxId: string;
  label: string;
  groupName: string | null;
  isPacked: boolean;
  lines: DueLine[];
}

export interface DueCostume {
  allocationId: string;
  itemId: string;
  code: string;
  name: string;
  /** Every bag holding it. More than one is normal, and any one will do. */
  bags: string[];
  available: number;
}

export interface DueForEvent {
  eventId: string;
  eventCode: string;
  eventName: string;
  /** Also the return-by date: everything comes back at the end of the day. */
  date: IsoDate;
  boxes: DueBox[];
  costumes: DueCostume[];
}

export interface HeldLine {
  itemId: string;
  code: string;
  name: string;
  /** What they genuinely still have to hand back. Never gross. */
  stillOwed: number;
  /** Handed in, not yet end-of-day verified. Explains a reduced figure. */
  awaitingEod: number;
  dueDate: IsoDate | null;
  bags: string[];
}

/** A box being held, or the loose group. One row on the return desk. */
export interface HeldGroup {
  boxId: string | null;
  boxLabel: string | null;
  lines: HeldLine[];
  /** Earliest unmet deadline across the group. */
  dueDate: IsoDate | null;
}

export interface PersonDesk {
  person: {
    id: string;
    sid: string;
    firstName: string;
    surname: string;
    gender: string;
    /** Issued at the desk. Their SID is the one thing they cannot look up. */
    isTemporary: boolean;
    country: string | null;
    /**
     * Shown, not revealed.
     *
     * The desk must CHECK this number on every collection — a wrong number is
     * an item nobody can chase — so it cannot sit behind a tap. Access to the
     * desk is now the access control, and viewing is no longer audited: the
     * check-out transaction already records who served whom, so a "viewed" row
     * per collection would add no fact and bury the entries that matter.
     * CHANGING it is still audited, because that changes the database.
     */
    phone: string | null;
  };
  /** Still to collect, by day. Empty is normal. */
  due: DueForEvent[];
  /**
   * Still to bring back, a box at a time. ONLY what is genuinely owed.
   *
   * Something handed in and waiting on the end-of-day check is no longer this
   * person's problem, so it does not belong on a list of things to chase them
   * for — a row reading "Box 901 · 0" under a "Return 0 items" button is one a
   * volunteer has to read, decide about and ignore.
   */
  held: HeldGroup[];
  /**
   * Handed back but not yet verified. Reported as a NUMBER rather than as rows,
   * because there is nothing to do about it here — it explains why the boxes
   * vanished without the figure looking like data loss.
   */
  awaitingEod: number;
  /**
   * Nothing due because they have ALREADY BEEN SERVED, as opposed to nothing
   * ever having been theirs. Telling somebody who collected an hour ago that
   * nothing is allocated to them reads as the system having lost their box.
   */
  alreadyCollected: boolean;
}

export async function getPersonDesk(sid: string): Promise<PersonDesk | null> {
  const actor = await requireCapability("person.lookup");

  /**
   * Gender scope is applied in the QUERY, not after it. A person outside the
   * caller's scope must be indistinguishable from one who does not exist —
   * "exists but not yours" leaks which list somebody is on.
   */
  const person = await db.person.findFirst({
    where: { sid: sid.trim(), gender: { in: visibleGenders(actor.genderScope) } },
    select: {
      id: true,
      sid: true,
      firstName: true,
      surname: true,
      gender: true,
      isTemporary: true,
      country: true,
      contact: { select: { phone: true } },
    },
  });
  if (!person) return null;

  const [events, boxes, allocations, held] = await Promise.all([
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
          select: {
            plannedQty: true,
            packedQty: true,
            item: { select: { id: true, code: true, name: true } },
          },
        },
      },
    }),
    db.costumeAllocation.findMany({
      where: { personId: person.id, event: { isActive: true }, collectedAt: null },
      select: { id: true, eventId: true, item: { select: { id: true, code: true, name: true } } },
    }),
    outstandingFor(person.id),
  ]);

  const itemIds = [
    ...new Set([
      ...allocations.map((a) => a.item.id),
      ...boxes.flatMap((b) => b.items.map((i) => i.item.id)),
      ...held.flatMap((g) => g.lines.map((l) => l.itemId)),
    ]),
  ];
  const [bagsByItem, stock] = await Promise.all([
    bagsForItems(itemIds),
    availableByItem(itemIds),
  ]);

  for (const group of held) {
    for (const line of group.lines) line.bags = bagsByItem.get(line.itemId) ?? [];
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
        /**
         * A line counted at zero is not in the crate, so it is dropped here
         * rather than shown as "×0" — the desk is a to-do list, and a row
         * nobody can action is one every volunteer reads and ignores.
         */
        lines: issuableLines(box.items, box.isPacked).map((line) => ({
          itemId: line.item.id,
          code: line.item.code,
          name: line.item.name,
          qty: issuableQty(line, box.isPacked),
          plannedQty: line.plannedQty,
          shortfall: shortfall(line, box.isPacked),
          available: stock.get(line.item.id) ?? 0,
        })),
      }))
      /** A packed box counted empty holds nothing. It leaves with its lines. */
      .filter((box) => box.lines.length > 0),
    costumes: allocations
      .filter((a) => a.eventId === event.id)
      .map((a) => ({
        allocationId: a.id,
        itemId: a.item.id,
        code: a.item.code,
        name: a.item.name,
        bags: bagsByItem.get(a.item.id) ?? [],
        available: stock.get(a.item.id) ?? 0,
      })),
  }));

  // An event this person has nothing for is dropped, not shown empty. A screen
  // full of "nothing here" is a screen nobody reads.
  const due = byEvent.filter((e) => e.boxes.length > 0 || e.costumes.length > 0);

  /**
   * Split, not filtered: the awaiting units still have to be accounted for on
   * screen, just not as something to action.
   */
  const owed = held.filter((group) =>
    group.lines.some((line) => line.stillOwed > 0),
  );
  for (const group of owed) group.lines = group.lines.filter((line) => line.stillOwed > 0);

  const awaitingEod = held
    .flatMap((group) => group.lines)
    .reduce((sum, line) => sum + line.awaitingEod, 0);

  /**
   * Two COUNTs for one word on the screen, so they only run when that word is
   * actually needed.
   *
   * `alreadyCollected` picks the wording when there is nothing left to collect:
   * "they have already collected everything" rather than "nothing is allocated
   * to them", which reads as the system having lost their box. That difference
   * matters — but only in the empty case, which is the minority of lookups.
   * Running the counts eagerly meant every SID lookup in the tent paid for a
   * distinction most of them never drew.
   */
  const alreadyCollected =
    due.length === 0 ? (await countCollected(person.id)) > 0 : false;

  return {
    person: { ...person, phone: person.contact?.phone ?? null },
    due,
    held: owed,
    awaitingEod,
    alreadyCollected,
  };
}

/** Boxes and costumes this person has already been handed, across all events. */
async function countCollected(personId: string): Promise<number> {
  const [boxes, costumes] = await Promise.all([
    db.box.count({ where: { leadPersonId: personId, collectedAt: { not: null } } }),
    db.costumeAllocation.count({ where: { personId, collectedAt: { not: null } } }),
  ]);
  return boxes + costumes;
}

/**
 * What this person still holds, grouped the way it went out.
 *
 * Props left in a box and come back in one, so the return desk settles a box
 * rather than a shopping list. Rows are per (box, item): the same prop owed
 * from two boxes is two rows, because a single summed row could not say how
 * much belonged to which, and the volunteer holding one box would have to do
 * the division themselves.
 *
 * `stillOwed` is the check-in cap — never gross, never the item total.
 */
async function outstandingFor(personId: string): Promise<HeldGroup[]> {
  const rows = await db.$queryRaw<
    Array<{
      boxId: string | null;
      boxLabel: string | null;
      itemId: string;
      code: string;
      name: string;
      stillOwed: bigint;
      awaitingEod: bigint;
      dueDate: Date | null;
    }>
  >`
    SELECT
      cl."boxId"                                                     AS "boxId",
      bx.label                                                       AS "boxLabel",
      i.id                                                           AS "itemId",
      i.code                                                         AS "code",
      i.name                                                         AS "name",
      SUM(cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty")::bigint
                                                                     AS "stillOwed",
      SUM(cl."pendingReturnedQty")::bigint                           AS "awaitingEod",
      MIN(cl."expectedReturnDate") FILTER (
        WHERE cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty" > 0
      )                                                              AS "dueDate"
    FROM "CheckoutLine" cl
    JOIN "CheckoutTransaction" ct ON ct.id = cl."transactionId"
    JOIN "Item" i ON i.id = cl."itemId"
    LEFT JOIN "Box" bx ON bx.id = cl."boxId"
    WHERE cl."personId" = ${personId}
      AND ct.status IN ('AWAITING_HANDOVER', 'COMPLETED')
    GROUP BY cl."boxId", bx.label, i.id, i.code, i.name
    HAVING SUM(cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty") > 0
        OR SUM(cl."pendingReturnedQty") > 0
  `;

  const byBox = new Map<string, HeldGroup>();
  const loose: HeldLine[] = [];

  for (const row of rows) {
    const line: HeldLine = {
      itemId: row.itemId,
      code: row.code,
      name: row.name,
      stillOwed: Number(row.stillOwed),
      awaitingEod: Number(row.awaitingEod),
      dueDate: row.dueDate ? fromDbDate(row.dueDate) : null,
      bags: [],
    };

    if (!row.boxId) {
      loose.push(line);
      continue;
    }
    const group = byBox.get(row.boxId) ?? {
      boxId: row.boxId,
      boxLabel: row.boxLabel,
      lines: [],
      dueDate: null,
    };
    group.lines.push(line);
    byBox.set(row.boxId, group);
  }

  const earliest = (lines: HeldLine[]) =>
    lines.reduce<IsoDate | null>(
      (min, l) => (l.dueDate && (!min || l.dueDate < min) ? l.dueDate : min),
      null,
    );

  const groups = [...byBox.values()];
  for (const group of groups) {
    group.lines.sort((a, b) => a.code.localeCompare(b.code));
    group.dueDate = earliest(group.lines);
  }
  if (loose.length > 0) {
    loose.sort((a, b) => a.code.localeCompare(b.code));
    groups.push({ boxId: null, boxLabel: null, lines: loose, dueDate: earliest(loose) });
  }

  // Most urgent first — the desk works through what is overdue. Boxes with no
  // deadline sort last rather than first, which a null would do.
  groups.sort((a, b) => (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"));
  return groups;
}

/**
 * Availability for display only — the desk re-checks under a lock at confirm.
 *
 * Delegates to `quantitiesForItems` rather than running its own SQL. The query
 * this replaced filtered checkout status in a LEFT JOIN condition, which nulls
 * the transaction but leaves the LINE in the SUM — so a cancelled collection
 * went on counting against stock forever and the released units never came
 * back on screen. One source of truth for availability, and this is not it.
 */
async function availableByItem(itemIds: string[]): Promise<Map<string, number>> {
  if (itemIds.length === 0) return new Map();

  const items = await db.item.findMany({
    where: { id: { in: itemIds } },
    select: { id: true, totalQty: true, damagedQty: true, lostQty: true },
  });
  const quantities = await quantitiesForItems(db, items);

  return new Map([...quantities].map(([id, q]) => [id, q.available]));
}

/**
 * Bags holding each item. No person filter: a bag belongs to nobody, it is
 * shared storage, and which bag a costume sits in has nothing to do with who
 * was allocated it.
 */
export async function bagsForItems(
  itemIds: readonly string[],
): Promise<Map<string, string[]>> {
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
