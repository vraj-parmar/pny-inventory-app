import { redirect } from "next/navigation";

import { ExportCard } from "@/components/exports/export-card";
import { hasCapability } from "@/lib/capabilities";
import { today } from "@/lib/dates";
import type { ExportKind } from "@/lib/services/exports";
import { EXPORTS, EXPORT_KINDS } from "@/lib/services/exports";
import { requireUser } from "@/lib/service";

/**
 * Exports (FR-114, docs/17-backup-and-exports.md).
 *
 * Each card is gated by the export's own capability, so this page shows exactly
 * what the signed-in user can actually produce — an absent export, never a
 * disabled one. The service re-checks regardless.
 */

export const metadata = { title: "Exports · PNY Inventory" };

/** These read over a period; the rest are a snapshot of right now. */
const DATE_RANGED: ReadonlySet<ExportKind> = new Set([
  "damage-loss",
  "transactions",
  "audit",
]);

/** Rendered first — it is the one to take before the event, not during. */
const HIGHLIGHTED: ReadonlySet<ExportKind> = new Set(["backup"]);

export default async function ExportsPage() {
  const user = await requireUser();

  const available = EXPORT_KINDS.filter((kind) =>
    hasCapability(user, EXPORTS[kind].capability),
  ).sort((a, b) => Number(HIGHLIGHTED.has(b)) - Number(HIGHLIGHTED.has(a)));

  if (available.length === 0) redirect("/");

  const eventToday = today();

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 md:px-6 md:py-8">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Exports</h1>
        <p className="mt-1 text-sm text-ink-soft">
          Excel files, generated when you ask for them. Every export is recorded
          in the audit log, and every one shows only what your access covers.
        </p>
      </header>

      <ul className="space-y-3">
        {available.map((kind) => (
          <ExportCard
            key={kind}
            kind={kind}
            label={EXPORTS[kind].label}
            description={EXPORTS[kind].description}
            dateRanged={DATE_RANGED.has(kind)}
            containsPhones={EXPORTS[kind].containsPhones ?? false}
            today={eventToday}
          />
        ))}
      </ul>
    </div>
  );
}
