import { redirect } from "next/navigation";

import { ReconciliationRunner } from "@/components/reconciliation/runner";
import { hasCapability } from "@/lib/capabilities";
import { requireUser } from "@/lib/service";

export const metadata = { title: "Reconciliation · PNY Inventory" };

/**
 * Reconciliation (docs/04-quantity-semantics.md).
 *
 * Derived counters are kept in step transactionally, which is not the same as
 * never drifting. This re-derives everything from the allocation rows — the
 * ledger — and reports what disagrees.
 */
export default async function ReconciliationPage() {
  const user = await requireUser();
  if (!hasCapability(user, "reconciliation.run")) redirect("/");

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 md:px-6 md:py-8">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">
          Reconciliation
        </h1>
        <p className="mt-1 text-sm text-ink-soft">
          Re-derives every quantity from the return allocations and reports what
          disagrees with the stored counters.
        </p>
        <p className="mt-3 rounded-[--radius-card] border border-line bg-surface-sunken p-3 text-sm text-ink-soft">
          <strong className="text-ink">It reports; it never repairs.</strong> A
          mismatch is evidence of a bug — patching the number would destroy the
          trace and leave the cause in place. Read the detail, find out how it
          happened, then correct it deliberately.
        </p>
      </header>

      <ReconciliationRunner />
    </div>
  );
}
