import type { Prisma } from "@/generated/prisma/client";
import type { DbClient } from "@/lib/audit";

/**
 * THE QUANTITY ENGINE (docs/04-quantity-semantics.md).
 *
 * For one person and one item there are three different numbers, and mixing
 * them up is the single easiest way to introduce a bug here. v1 shipped at
 * least three live bugs from exactly this confusion. Every quantity in the app
 * resolves to one of these — if you find yourself inventing a fourth, stop.
 *
 *   onLoan      = qty − verifiedReturnedQty
 *                 Still charged to the person, and NOT on the shelf.
 *                 Used by: availability, "who has what".
 *
 *   awaitingEod = pendingReturnedQty
 *                 Handed in, not yet verified. DISPLAY ONLY, never arithmetic.
 *
 *   stillOwed   = qty − verifiedReturnedQty − pendingReturnedQty
 *                 Genuinely still to hand back.
 *                 Used by: overdue chasing, the check-in cap.
 *
 *   available(item) = totalQty − onLoan − damagedQty − lostQty
 *
 * Rules 1 and 2 point in opposite directions ON PURPOSE. A pending return is
 * simultaneously "not yet back in stock" and "no longer owed". Both are true;
 * the units are in limbo and limbo belongs to neither pool.
 *
 * NEVER expose gross ("ever taken out, ignoring returns"). v1 showed it on the
 * return list and told people they owed items they had already handed back.
 */

/**
 * Checkout transactions that count against stock.
 *
 * AWAITING_HANDOVER counts: stock commits at CONFIRMATION, not at handover,
 * because otherwise a second desk could promise the same last unit while a
 * volunteer walks to the rack. CANCELLED releases it.
 */
const COUNTS_AGAINST_STOCK = ["AWAITING_HANDOVER", "COMPLETED"] as const;

export interface ItemQuantities {
  totalQty: number;
  onLoan: number;
  damagedQty: number;
  lostQty: number;
  available: number;
}

interface ItemStockRow {
  id: string;
  totalQty: number;
  damagedQty: number;
  lostQty: number;
}

/**
 * `onLoan` per item, for the given items (or all when omitted).
 *
 * Items with nothing out are absent from the map — callers must treat a missing
 * key as 0 rather than as "unknown".
 */
export async function onLoanByItem(
  client: DbClient,
  itemIds?: readonly string[],
): Promise<Map<string, number>> {
  if (itemIds && itemIds.length === 0) return new Map();

  const rows = itemIds
    ? await client.$queryRaw<Array<{ itemId: string; onLoan: bigint }>>`
        SELECT cl."itemId"                                   AS "itemId",
               SUM(cl.qty - cl."verifiedReturnedQty")::bigint AS "onLoan"
        FROM "CheckoutLine" cl
        JOIN "CheckoutTransaction" ct ON ct.id = cl."transactionId"
        WHERE ct.status = ANY(${COUNTS_AGAINST_STOCK}::"CheckoutStatus"[])
          AND cl."itemId" = ANY(${itemIds}::text[])
        GROUP BY cl."itemId"
      `
    : await client.$queryRaw<Array<{ itemId: string; onLoan: bigint }>>`
        SELECT cl."itemId"                                   AS "itemId",
               SUM(cl.qty - cl."verifiedReturnedQty")::bigint AS "onLoan"
        FROM "CheckoutLine" cl
        JOIN "CheckoutTransaction" ct ON ct.id = cl."transactionId"
        WHERE ct.status = ANY(${COUNTS_AGAINST_STOCK}::"CheckoutStatus"[])
        GROUP BY cl."itemId"
      `;

  return new Map(rows.map((row) => [row.itemId, Number(row.onLoan)]));
}

/** Combine stock columns with on-loan totals into the four public figures. */
export function computeQuantities(
  item: ItemStockRow,
  onLoan: number,
): ItemQuantities {
  return {
    totalQty: item.totalQty,
    onLoan,
    damagedQty: item.damagedQty,
    lostQty: item.lostQty,
    available: item.totalQty - onLoan - item.damagedQty - item.lostQty,
  };
}

/** Quantities for a batch of items, keyed by item id. */
export async function quantitiesForItems(
  client: DbClient,
  items: readonly ItemStockRow[],
): Promise<Map<string, ItemQuantities>> {
  const onLoan = await onLoanByItem(
    client,
    items.map((item) => item.id),
  );

  return new Map(
    items.map((item) => [item.id, computeQuantities(item, onLoan.get(item.id) ?? 0)]),
  );
}

/**
 * `available` for MANY items at once, read inside a transaction.
 *
 * ALWAYS call this after `lockItems` — reading availability without the lock
 * held is exactly the race that lets two desks oversell the last unit.
 *
 * It replaced a single-item version the caller was looping over — one round trip
 * per item, **with the item locks already held**. That cost twice: a query per
 * item on a database billed by compute-time, and a lock hold stretched across
 * every one of those round trips, which is exactly when a second desk is
 * waiting on the same crate.
 *
 * Items absent from the map do not exist; the caller decides what that means.
 */
export async function availableForUpdateMany(
  tx: Prisma.TransactionClient,
  itemIds: string[],
): Promise<Map<string, number>> {
  if (itemIds.length === 0) return new Map();

  const rows = await tx.$queryRaw<Array<{ itemId: string; available: bigint }>>`
    SELECT
      i.id AS "itemId",
      (
        i."totalQty" - i."damagedQty" - i."lostQty" - COALESCE((
          SELECT SUM(cl.qty - cl."verifiedReturnedQty")
          FROM "CheckoutLine" cl
          JOIN "CheckoutTransaction" ct ON ct.id = cl."transactionId"
          WHERE cl."itemId" = i.id
            AND ct.status = ANY(${COUNTS_AGAINST_STOCK}::"CheckoutStatus"[])
        ), 0)
      )::bigint AS "available"
    FROM "Item" i
    WHERE i.id = ANY(${itemIds}::text[])
  `;

  return new Map(rows.map((row) => [row.itemId, Number(row.available)]));
}

/**
 * `stillOwed` per item for one person — the CHECK-IN CAP.
 *
 * Capped per PERSON, never per item. In v1 the client capped correctly but the
 * server checked against the item-wide total, so a holder could return more
 * than their own share (docs/04, worked example 5).
 */
export async function stillOwedByItem(
  client: DbClient,
  personId: string,
): Promise<Map<string, number>> {
  const rows = await client.$queryRaw<
    Array<{ itemId: string; stillOwed: bigint }>
  >`
    SELECT cl."itemId" AS "itemId",
           SUM(cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty")::bigint
             AS "stillOwed"
    FROM "CheckoutLine" cl
    JOIN "CheckoutTransaction" ct ON ct.id = cl."transactionId"
    WHERE cl."personId" = ${personId}
      AND ct.status = ANY(${COUNTS_AGAINST_STOCK}::"CheckoutStatus"[])
    GROUP BY cl."itemId"
    HAVING SUM(cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty") > 0
  `;

  return new Map(rows.map((row) => [row.itemId, Number(row.stillOwed)]));
}

/** Item status chip, derived from live numbers. */
export type StockStatus = "AVAILABLE" | "SOME_OUT" | "ALL_OUT" | "NONE";

export function stockStatus(q: ItemQuantities): StockStatus {
  if (q.totalQty === 0) return "NONE";
  if (q.onLoan === 0) return "AVAILABLE";
  return q.available > 0 ? "SOME_OUT" : "ALL_OUT";
}

export const STOCK_STATUS_LABEL: Record<StockStatus, string> = {
  AVAILABLE: "Available",
  SOME_OUT: "Some out",
  ALL_OUT: "All out",
  NONE: "No stock",
};
