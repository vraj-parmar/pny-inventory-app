import { db } from "@/lib/db";
import { fromDbDate, today as todayInParis, type IsoDate } from "@/lib/dates";
import { visibleGenders } from "@/lib/capabilities";
import { requireCapability } from "@/lib/service";

/**
 * Who still owes what.
 *
 * The chasing list. Everything here is a conversation somebody has to have, so
 * it is grouped by URGENCY rather than by person or by item: overdue first,
 * then today, then what is coming.
 *
 * STILL OWED, never gross. v1 showed "ever taken out, ignoring returns" on its
 * return list and told people they owed things they had already handed back —
 * the single worst bug it had, because it destroyed trust in every other number
 * on the screen. Units awaiting the end-of-day check are subtracted too: they
 * are physically back, and chasing somebody for them is the same mistake.
 *
 * Grouped BY BOX, because that is the conversation. "You still have Box 903"
 * is actionable; "you still have four of P-003" is a puzzle for the person
 * holding it.
 */

export interface OwedLine {
  itemId: string;
  code: string;
  name: string;
  /** PROP or COSTUME. The screen does not use it; the export does, so a
   *  costume can be told from a prop without decoding the code prefix. */
  type: string;
  /**
   * The day this was collected for, from the CHECK-OUT, not from the box.
   *
   * The row-level `eventName` is the box's event, so it is null for every
   * costume — costumes have no box. `CheckoutTransaction.eventId` is the
   * authoritative "which day this collection was for" and is set for both.
   *
   * Aggregated rather than grouped, so adding it does not split a line in two
   * and change what the screen shows. Two collections of the same costume on
   * different days land in one line reading "Parade Day, Procession Day",
   * which is the truth about that garment.
   */
  eventName: string | null;
  stillOwed: number;
}

export interface OwedRow {
  personId: string;
  sid: string;
  personName: string;
  gender: string;
  /** Null for things taken loose, which never had a box. */
  boxId: string | null;
  boxLabel: string | null;
  eventName: string | null;
  dueDate: IsoDate;
  daysOverdue: number;
  units: number;
  lines: OwedLine[];
  /**
   * The number itself. Chasing IS the purpose of this list, so hiding it behind
   * a tap put a step between the volunteer and the only action the screen
   * offers. Access to the screen is the control.
   */
  phone: string | null;
}

export interface StillOwed {
  today: IsoDate;
  overdue: OwedRow[];
  dueToday: OwedRow[];
  tomorrow: OwedRow[];
  later: OwedRow[];
  totalUnits: number;
}

export interface OwedFilters {
  sid?: string;
  name?: string;
}

export async function getStillOwed(filters: OwedFilters = {}): Promise<StillOwed> {
  const actor = await requireCapability("overdue.view");
  const genders = visibleGenders(actor.genderScope);

  /**
   * "Today" is computed ONCE here, on the server, and every comparison uses it.
   * Two volunteers standing together must see the same overdue list, and a
   * phone set to another timezone must not produce a different one.
   */
  const now = todayInParis();

  const sid = filters.sid?.trim() ?? "";
  const name = filters.name?.trim() ?? "";

  const rows = await db.$queryRaw<
    Array<{
      personId: string;
      sid: string;
      firstName: string;
      surname: string;
      gender: string;
      boxId: string | null;
      boxLabel: string | null;
      eventName: string | null;
      itemId: string;
      code: string;
      name: string;
      type: string;
      lineEventName: string | null;
      stillOwed: bigint;
      dueDate: Date;
      phone: string | null;
    }>
  >`
    SELECT
      p.id                                                           AS "personId",
      p.sid                                                          AS "sid",
      p."firstName"                                                  AS "firstName",
      p.surname                                                      AS "surname",
      p.gender::text                                                 AS "gender",
      cl."boxId"                                                     AS "boxId",
      bx.label                                                       AS "boxLabel",
      ev.name                                                        AS "eventName",
      i.id                                                           AS "itemId",
      i.code                                                         AS "code",
      i.name                                                         AS "name",
      i.type::text                                                   AS "type",
      STRING_AGG(DISTINCT COALESCE(tev.name, ev.name), ', '
                 ORDER BY COALESCE(tev.name, ev.name))               AS "lineEventName",
      SUM(cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty")::bigint
                                                                     AS "stillOwed",
      MIN(cl."expectedReturnDate")                                   AS "dueDate",
      pc.phone                                                       AS "phone"
    FROM "CheckoutLine" cl
    JOIN "CheckoutTransaction" ct ON ct.id = cl."transactionId"
    JOIN "Person" p ON p.id = cl."personId"
    JOIN "Item" i ON i.id = cl."itemId"
    LEFT JOIN "Box" bx ON bx.id = cl."boxId"
    LEFT JOIN "Event" ev ON ev.id = bx."eventId"
    -- The check-out's own event. Set for costumes too, where the box is null.
    LEFT JOIN "Event" tev ON tev.id = ct."eventId"
    LEFT JOIN "PersonContact" pc ON pc."personId" = p.id
    WHERE ct.status IN ('AWAITING_HANDOVER', 'COMPLETED')
      AND p.gender = ANY(${genders}::"Gender"[])
      AND (${sid} = '' OR p.sid ILIKE '%' || ${sid} || '%')
      AND (${name} = '' OR p."firstName" ILIKE '%' || ${name} || '%'
                        OR p.surname   ILIKE '%' || ${name} || '%')
    GROUP BY p.id, p.sid, p."firstName", p.surname, p.gender,
             cl."boxId", bx.label, ev.name, i.id, i.code, i.name, i.type, pc.phone
    HAVING SUM(cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty") > 0
  `;

  // One row per (person, box), with the items folded in.
  const grouped = new Map<string, OwedRow>();

  for (const row of rows) {
    const key = `${row.personId} ${row.boxId ?? ""}`;
    const dueDate = fromDbDate(row.dueDate);

    const existing = grouped.get(key);
    if (existing) {
      existing.lines.push({
        itemId: row.itemId,
        code: row.code,
        name: row.name,
        type: row.type,
        eventName: row.lineEventName,
        stillOwed: Number(row.stillOwed),
      });
      existing.units += Number(row.stillOwed);
      if (dueDate < existing.dueDate) existing.dueDate = dueDate;
      continue;
    }

    grouped.set(key, {
      personId: row.personId,
      sid: row.sid,
      personName: `${row.firstName} ${row.surname}`.trim(),
      gender: row.gender,
      boxId: row.boxId,
      boxLabel: row.boxLabel,
      eventName: row.eventName,
      dueDate,
      daysOverdue: 0,
      units: Number(row.stillOwed),
      lines: [
        {
          itemId: row.itemId,
          code: row.code,
          name: row.name,
          type: row.type,
          eventName: row.lineEventName,
          stillOwed: Number(row.stillOwed),
        },
      ],
      phone: row.phone,
    });
  }

  const all = [...grouped.values()];
  for (const row of all) {
    row.lines.sort((a, b) => a.code.localeCompare(b.code));
    row.daysOverdue = Math.max(0, daysBetween(row.dueDate, now));
  }
  all.sort(
    (a, b) => a.dueDate.localeCompare(b.dueDate) || a.personName.localeCompare(b.personName),
  );

  const tomorrow = addDay(now);

  return {
    today: now,
    overdue: all.filter((r) => r.dueDate < now),
    dueToday: all.filter((r) => r.dueDate === now),
    tomorrow: all.filter((r) => r.dueDate === tomorrow),
    later: all.filter((r) => r.dueDate > tomorrow),
    totalUnits: all.reduce((sum, r) => sum + r.units, 0),
  };
}

/** Whole days from `from` to `to`. Both are Paris dates, so this is exact. */
function daysBetween(from: IsoDate, to: IsoDate): number {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000,
  );
}

function addDay(date: IsoDate): IsoDate {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10) as IsoDate;
}
