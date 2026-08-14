import { db } from "@/lib/db";
import { CHECKS } from "@/lib/reconciliation-checks";
import type { CheckId } from "@/lib/reconciliation-checks";
import { requireCapability } from "@/lib/service";
import { auditedTransaction } from "@/lib/tx";

export { CHECKS, CHECK_DESCRIPTIONS } from "@/lib/reconciliation-checks";
export type { CheckId } from "@/lib/reconciliation-checks";

/**
 * Reconciliation (docs/04-quantity-semantics.md).
 *
 * The counters on `CheckoutLine` are derived data kept in step transactionally.
 * Derived data drifts; assume it will and check.
 *
 * IT REPORTS. IT NEVER REPAIRS.
 *
 * That is not timidity — a mismatch is EVIDENCE of a bug, and silently patching
 * the number destroys the only trace of what went wrong while leaving the cause
 * in place to do it again. Every check below re-derives from the allocation
 * rows, which are the ledger; the counters are the cache.
 */

/**
 * A type alias rather than an interface on purpose: Prisma's `InputJsonValue`
 * requires an index signature, and a named interface can never satisfy one, so
 * an interface here fails to compile the moment a mismatch is written to the
 * audit payload.
 */
export type Mismatch = {
  check: CheckId;
  entity: string;
  detail: string;
  expected: number | null;
  actual: number | null;
};

export interface ReconciliationReport {
  ranAt: Date;
  durationMs: number;
  mismatches: Mismatch[];
  /** Checks that found nothing, so a clean run says so explicitly. */
  passed: CheckId[];
  failed: CheckId[];
}

type Row = Record<string, unknown>;

function num(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  return typeof value === "bigint" ? Number(value) : Number(value);
}

/**
 * R1 and R2 — the counters against the allocation ledger.
 *
 * A single query covering both, because they share the expensive join and
 * running it twice on a live desk is wasted work.
 */
async function checkCounters(): Promise<Mismatch[]> {
  const rows = await db.$queryRaw<Row[]>`
    SELECT cl.id,
           cl.qty,
           cl."verifiedReturnedQty" AS "storedVerified",
           cl."pendingReturnedQty"  AS "storedPending",
           COALESCE(SUM(ra.qty) FILTER (
             WHERE ra."reversedAt" IS NULL AND rl."eodStatus" = 'VERIFIED'
           ), 0)::int AS "derivedVerified",
           COALESCE(SUM(ra.qty) FILTER (
             WHERE ra."reversedAt" IS NULL AND rl."eodStatus" = 'AWAITING_EOD'
           ), 0)::int AS "derivedPending",
           i.code
    FROM "CheckoutLine" cl
    JOIN "Item" i ON i.id = cl."itemId"
    LEFT JOIN "ReturnAllocation" ra ON ra."checkoutLineId" = cl.id
    LEFT JOIN "ReturnLine" rl ON rl.id = ra."returnLineId"
    GROUP BY cl.id, cl.qty, cl."verifiedReturnedQty", cl."pendingReturnedQty", i.code
  `;

  const mismatches: Mismatch[] = [];

  for (const row of rows) {
    const id = String(row["id"]);
    const code = String(row["code"]);

    const storedVerified = num(row["storedVerified"]) ?? 0;
    const derivedVerified = num(row["derivedVerified"]) ?? 0;
    if (storedVerified !== derivedVerified) {
      mismatches.push({
        check: "R1",
        entity: `CheckoutLine ${id} (${code})`,
        detail: "verifiedReturnedQty does not match its verified allocations",
        expected: derivedVerified,
        actual: storedVerified,
      });
    }

    const storedPending = num(row["storedPending"]) ?? 0;
    const derivedPending = num(row["derivedPending"]) ?? 0;
    if (storedPending !== derivedPending) {
      mismatches.push({
        check: "R2",
        entity: `CheckoutLine ${id} (${code})`,
        detail: "pendingReturnedQty does not match its awaiting-EoD allocations",
        expected: derivedPending,
        actual: storedPending,
      });
    }

    const qty = num(row["qty"]) ?? 0;
    if (storedVerified + storedPending > qty) {
      mismatches.push({
        check: "R3",
        entity: `CheckoutLine ${id} (${code})`,
        detail: "Repaid more than was lent — returned quantity exceeds the line",
        expected: qty,
        actual: storedVerified + storedPending,
      });
    }
  }

  return mismatches;
}

/** R4 — a failed return line must leave no live allocation behind. */
async function checkFailedAllocations(): Promise<Mismatch[]> {
  const rows = await db.$queryRaw<Row[]>`
    SELECT ra.id, ra.qty, rl.id AS "returnLineId", i.code
    FROM "ReturnAllocation" ra
    JOIN "ReturnLine" rl ON rl.id = ra."returnLineId"
    JOIN "Item" i ON i.id = rl."itemId"
    WHERE rl."eodStatus" = 'FAILED' AND ra."reversedAt" IS NULL
  `;

  return rows.map((row) => ({
    check: "R4" as const,
    entity: `ReturnAllocation ${String(row["id"])} (${String(row["code"])})`,
    detail:
      "Allocation is still live on a FAILED return line — the units should have gone back to outstanding",
    expected: null,
    actual: num(row["qty"]),
  }));
}

/**
 * R5 and R6 — the item-level figures an operator can act on.
 *
 * R6 needs care. `available` is DEFINED as `total - onLoan - damaged - lost`,
 * so asserting that identity against itself always passes and tells you
 * nothing — a check that cannot fail is worse than no check, because it reads
 * as assurance. So R6 instead compares the app's OWN production quantity path
 * (`onLoanByItem`, the one every screen renders from) against the independent
 * derivation below. Two implementations disagreeing is a real, findable bug;
 * an algebraic identity restating itself is not.
 */
async function checkItems(): Promise<Mismatch[]> {
  const { onLoanByItem } = await import("@/lib/quantities");

  const rows = await db.$queryRaw<Row[]>`
    SELECT i.id, i.code, i."totalQty", i."damagedQty", i."lostQty",
           COALESCE(SUM(
             CASE WHEN ct.status IN ('AWAITING_HANDOVER', 'COMPLETED')
                  THEN cl.qty - cl."verifiedReturnedQty"
                  ELSE 0 END
           ), 0)::int AS "onLoan"
    FROM "Item" i
    LEFT JOIN "CheckoutLine" cl ON cl."itemId" = i.id
    LEFT JOIN "CheckoutTransaction" ct ON ct.id = cl."transactionId"
    GROUP BY i.id, i.code, i."totalQty", i."damagedQty", i."lostQty"
  `;

  // The figure the app itself would show, from the production code path.
  const appOnLoan = await onLoanByItem(db);

  const mismatches: Mismatch[] = [];

  for (const row of rows) {
    const id = String(row["id"]);
    const code = String(row["code"]);
    const total = num(row["totalQty"]) ?? 0;
    const damaged = num(row["damagedQty"]) ?? 0;
    const lost = num(row["lostQty"]) ?? 0;
    const derivedOnLoan = num(row["onLoan"]) ?? 0;
    const available = total - derivedOnLoan - damaged - lost;

    if (derivedOnLoan < 0) {
      mismatches.push({
        check: "R5",
        entity: `Item ${code}`,
        detail: "Negative on loan — more has been returned than was ever taken",
        expected: 0,
        actual: derivedOnLoan,
      });
    }

    if (available < 0) {
      mismatches.push({
        check: "R5",
        entity: `Item ${code}`,
        detail:
          "Negative availability — stock has been lent that does not exist. Check the total against a physical count.",
        expected: 0,
        actual: available,
      });
    }

    const fromApp = appOnLoan.get(id) ?? 0;
    if (fromApp !== derivedOnLoan) {
      mismatches.push({
        check: "R6",
        entity: `Item ${code}`,
        detail:
          "The app's on-loan figure disagrees with an independent re-derivation — one of the two quantity paths is wrong, and screens are rendering the first",
        expected: derivedOnLoan,
        actual: fromApp,
      });
    }
  }

  return mismatches;
}

/** R7 — the denormalised personId on a line must match its transaction. */
async function checkLineOwnership(): Promise<Mismatch[]> {
  const rows = await db.$queryRaw<Row[]>`
    SELECT cl.id, p1.sid AS "linePerson", p2.sid AS "transactionPerson"
    FROM "CheckoutLine" cl
    JOIN "CheckoutTransaction" ct ON ct.id = cl."transactionId"
    JOIN "Person" p1 ON p1.id = cl."personId"
    JOIN "Person" p2 ON p2.id = ct."personId"
    WHERE cl."personId" <> ct."personId"
  `;

  return rows.map((row) => ({
    check: "R7" as const,
    entity: `CheckoutLine ${String(row["id"])}`,
    detail: `Line belongs to SID ${String(row["linePerson"])} but its transaction belongs to SID ${String(row["transactionPerson"])}`,
    expected: null,
    actual: null,
  }));
}

/** R8 — a return line's allocations must account for exactly its quantity. */
async function checkAllocationTotals(): Promise<Mismatch[]> {
  const rows = await db.$queryRaw<Row[]>`
    SELECT rl.id, rl.qty, rl."eodStatus", i.code,
           COALESCE(SUM(ra.qty) FILTER (WHERE ra."reversedAt" IS NULL), 0)::int AS "allocated"
    FROM "ReturnLine" rl
    JOIN "Item" i ON i.id = rl."itemId"
    LEFT JOIN "ReturnAllocation" ra ON ra."returnLineId" = rl.id
    -- A failed line's allocations are reversed by design, so it is exempt.
    WHERE rl."eodStatus" <> 'FAILED'
    GROUP BY rl.id, rl.qty, rl."eodStatus", i.code
  `;

  const mismatches: Mismatch[] = [];

  for (const row of rows) {
    const qty = num(row["qty"]) ?? 0;
    const allocated = num(row["allocated"]) ?? 0;
    if (qty !== allocated) {
      mismatches.push({
        check: "R8",
        entity: `ReturnLine ${String(row["id"])} (${String(row["code"])})`,
        detail: "Allocations do not sum to the returned quantity",
        expected: qty,
        actual: allocated,
      });
    }
  }

  return mismatches;
}

/**
 * Runs every check.
 *
 * Audited as `RECONCILIATION_RUN`, plus a separate `RECONCILIATION_MISMATCH`
 * when anything is found — so "when did this first appear?" is answerable from
 * the log rather than from memory.
 */
export async function runReconciliation(): Promise<ReconciliationReport> {
  const actor = await requireCapability("reconciliation.run");
  const started = Date.now();

  const mismatches = (
    await Promise.all([
      checkCounters(),
      checkFailedAllocations(),
      checkItems(),
      checkLineOwnership(),
      checkAllocationTotals(),
    ])
  ).flat();

  const durationMs = Date.now() - started;
  const failed = [...new Set(mismatches.map((m) => m.check))].sort();
  const passed = CHECKS.filter((check) => !failed.includes(check));

  const report: ReconciliationReport = {
    ranAt: new Date(),
    durationMs,
    mismatches,
    passed,
    failed,
  };

  await auditedTransaction(actor, async () => ({
    result: undefined,
    audit: {
      action: "RECONCILIATION_RUN",
      entityType: "Reconciliation",
      summary:
        mismatches.length === 0
          ? `Reconciliation clean — all ${CHECKS.length} checks passed`
          : `Reconciliation found ${mismatches.length} mismatch(es) across ${failed.length} check(s)`,
      data: { durationMs, passed, failed, mismatchCount: mismatches.length },
    },
  }));

  if (mismatches.length > 0) {
    await auditedTransaction(actor, async () => ({
      result: undefined,
      audit: {
        action: "RECONCILIATION_MISMATCH",
        entityType: "Reconciliation",
        outcome: "FAILURE",
        summary: `${mismatches.length} mismatch(es): ${failed.join(", ")}`,
        // Capped: a systemic fault could produce thousands, and an audit row
        // that will not render is an audit row nobody reads.
        data: { mismatches: mismatches.slice(0, 100), truncated: mismatches.length > 100 },
      },
    }));
  }

  return report;
}

/**
 * The cheap subset, for the dashboard.
 *
 * R5 is what an operator can act on immediately — negative availability means
 * stock has been lent that does not exist — so it should surface without
 * anybody remembering to run a job.
 */
export async function countCriticalMismatches(): Promise<number> {
  const rows = await db.$queryRaw<Row[]>`
    SELECT COUNT(*)::int AS count FROM (
      SELECT i.id,
             i."totalQty" - COALESCE(SUM(cl.qty - cl."verifiedReturnedQty"), 0)
               - i."damagedQty" - i."lostQty" AS available
      FROM "Item" i
      LEFT JOIN "CheckoutLine" cl ON cl."itemId" = i.id
      LEFT JOIN "CheckoutTransaction" ct ON ct.id = cl."transactionId"
        AND ct.status IN ('AWAITING_HANDOVER', 'COMPLETED')
      GROUP BY i.id, i."totalQty", i."damagedQty", i."lostQty"
    ) AS totals
    WHERE available < 0
  `;

  return num(rows[0]?.["count"]) ?? 0;
}
