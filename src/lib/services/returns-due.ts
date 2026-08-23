import { visibleGenders } from "@/lib/capabilities";
import { db } from "@/lib/db";
import { fromDbDate, today } from "@/lib/dates";
import type { IsoDate } from "@/lib/dates";
import { requireCapability } from "@/lib/service";

/**
 * Returns due and overdue (docs/09-flow-overdue.md).
 *
 * THE definition: a person is overdue for an item when their STILL OWED
 * quantity is above zero and the check-out line's expected return date has
 * passed.
 *
 * Two parts of that are load-bearing:
 *
 *  - STILL OWED, never on-loan and never gross (FR-61). Someone who handed
 *    items back an hour ago is not overdue, even though the EoD check has not
 *    run and the stock is not yet available. Chasing them would be wrong. v1
 *    showed gross here and told people they owed things they had returned.
 *
 *  - PER CHECK-OUT LINE, not per person. Someone can be overdue on one line
 *    and perfectly fine on another with a later date.
 *
 * "Today" comes from the server in the event timezone — never the browser.
 */

export interface DueRow {
  personId: string;
  sid: string;
  personName: string;
  itemId: string;
  code: string;
  itemName: string;
  /**
   * The box it went out in. Chasing an overdue prop means asking for a box
   * back, so the box is what the row has to name — "P-003 Garland" tells the
   * person nothing about what to go and find.
   */
  boxLabel: string | null;
  /** The only quantity shown. */
  stillOwed: number;
  /** Handed in, awaiting the EoD check — explains a reduced figure. */
  awaitingEod: number;
  dueDate: IsoDate;
  daysOverdue: number;
  hasPhone: boolean;
}

export interface ReturnsDue {
  today: IsoDate;
  overdue: DueRow[];
  dueToday: DueRow[];
  tomorrow: DueRow[];
  later: DueRow[];
}

export interface ReturnsDueFilters {
  sid?: string;
  name?: string;
  itemId?: string;
}

export async function getReturnsDue(
  filters: ReturnsDueFilters = {},
): Promise<ReturnsDue> {
  const actor = await requireCapability("overdue.view");
  const genders = visibleGenders(actor.genderScope);
  const now = today();

  const sid = filters.sid?.trim() ?? "";
  const name = filters.name?.trim() ?? "";
  const itemId = filters.itemId?.trim() ?? "";

  /**
   * Grouped by person + item + due date, so two check-outs of the same item on
   * different dates stay separate — they are separate obligations with
   * separate deadlines.
   *
   * `awaitingEod` is summed across the whole (person, item) rather than the
   * date group: it explains why a figure looks small, and pending returns are
   * FIFO-allocated so tying them to one date would mislead.
   */
  const rows = await db.$queryRaw<
    Array<{
      personId: string;
      sid: string;
      firstName: string;
      surname: string;
      itemId: string;
      code: string;
      itemName: string;
      boxLabel: string | null;
      stillOwed: bigint;
      awaitingEod: bigint;
      dueDate: Date;
      hasPhone: boolean;
    }>
  >`
    SELECT
      p.id                                                   AS "personId",
      p.sid                                                  AS "sid",
      p."firstName"                                          AS "firstName",
      p.surname                                              AS "surname",
      i.id                                                   AS "itemId",
      i.code                                                 AS "code",
      i.name                                                 AS "itemName",
      bx.label                                               AS "boxLabel",
      SUM(cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty")::bigint
                                                             AS "stillOwed",
      COALESCE((
        SELECT SUM(cl2."pendingReturnedQty")
        FROM "CheckoutLine" cl2
        JOIN "CheckoutTransaction" ct2 ON ct2.id = cl2."transactionId"
        WHERE cl2."personId" = p.id
          AND cl2."itemId" = i.id
          AND ct2.status IN ('AWAITING_HANDOVER', 'COMPLETED')
      ), 0)::bigint                                          AS "awaitingEod",
      cl."expectedReturnDate"                                AS "dueDate",
      (pc.phone IS NOT NULL)                                 AS "hasPhone"
    FROM "CheckoutLine" cl
    JOIN "CheckoutTransaction" ct ON ct.id = cl."transactionId"
    JOIN "Person" p ON p.id = cl."personId"
    JOIN "Item" i ON i.id = cl."itemId"
    LEFT JOIN "Box" bx ON bx.id = cl."boxId"
    LEFT JOIN "PersonContact" pc ON pc."personId" = p.id
    WHERE ct.status IN ('AWAITING_HANDOVER', 'COMPLETED')
      AND p.gender = ANY(${genders}::"Gender"[])
      AND (${sid} = '' OR p.sid ILIKE '%' || ${sid} || '%')
      AND (${name} = '' OR p."firstName" ILIKE '%' || ${name} || '%'
                        OR p.surname   ILIKE '%' || ${name} || '%')
      AND (${itemId} = '' OR i.id = ${itemId})
    GROUP BY p.id, p.sid, p."firstName", p.surname,
             i.id, i.code, i.name, bx.label, cl."expectedReturnDate", pc.phone
    HAVING SUM(cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty") > 0
    ORDER BY cl."expectedReturnDate" ASC, p.surname ASC
  `;

  const all: DueRow[] = rows.map((row) => {
    const dueDate = fromDbDate(row.dueDate);
    return {
      personId: row.personId,
      sid: row.sid,
      personName: `${row.firstName} ${row.surname}`.trim(),
      itemId: row.itemId,
      code: row.code,
      itemName: row.itemName,
      boxLabel: row.boxLabel,
      stillOwed: Number(row.stillOwed),
      awaitingEod: Number(row.awaitingEod),
      dueDate,
      daysOverdue: Math.max(
        0,
        Math.round(
          (Date.parse(`${now}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`)) /
            86_400_000,
        ),
      ),
      hasPhone: row.hasPhone,
    };
  });

  const tomorrowDate = new Date(Date.parse(`${now}T00:00:00Z`) + 86_400_000)
    .toISOString()
    .slice(0, 10);

  return {
    today: now,
    // Oldest first — the most urgent at the top.
    overdue: all.filter((row) => row.dueDate < now),
    dueToday: all.filter((row) => row.dueDate === now),
    tomorrow: all.filter((row) => row.dueDate === tomorrowDate),
    later: all.filter((row) => row.dueDate > tomorrowDate),
  };
}

/** Items currently out, for the filter dropdown. */
export async function getItemsWithLoans(): Promise<
  Array<{ id: string; code: string; name: string }>
> {
  await requireCapability("overdue.view");

  const rows = await db.$queryRaw<Array<{ id: string; code: string; name: string }>>`
    SELECT DISTINCT i.id, i.code, i.name
    FROM "CheckoutLine" cl
    JOIN "CheckoutTransaction" ct ON ct.id = cl."transactionId"
    JOIN "Item" i ON i.id = cl."itemId"
    WHERE ct.status IN ('AWAITING_HANDOVER', 'COMPLETED')
      AND cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty" > 0
    ORDER BY i.code
  `;
  return rows;
}
