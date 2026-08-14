import Link from "next/link";
import { redirect } from "next/navigation";

import { NewGroup } from "@/components/groups/new-group";
import { EmptyState } from "@/components/states";
import { hasCapability } from "@/lib/capabilities";
import { getFeasibility, listGroups } from "@/lib/services/groups";
import { requireUser } from "@/lib/service";

/**
 * PNY group planning (docs/10-flow-pny-groups.md).
 *
 * The feasibility banner is the reason this screen exists rather than a
 * spreadsheet: total planned across every group versus stock, visible weeks
 * early, while there is still time to source more. It reports and never blocks
 * — groups are planned by different people, and refusing to save because
 * another group wants the same costume just hides the clash.
 */

export const metadata = { title: "Groups · PNY Inventory" };

export default async function GroupsPage() {
  const user = await requireUser();
  if (!hasCapability(user, "group.manage")) redirect("/");

  const [groups, feasibility] = await Promise.all([listGroups(), getFeasibility()]);

  const planned = groups.reduce((sum, group) => sum + group.plannedUnits, 0);
  const packed = groups.filter((group) => group.isPacked).length;

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 md:px-6 md:py-8">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Groups</h1>
        <p className="mt-1 text-sm text-ink-soft">
          Pre-planned collections for PNY. A group list is a{" "}
          <strong className="text-ink">plan, not a loan</strong> — it reserves no
          stock, so it stays editable right up to the day.
        </p>
      </header>

      {groups.length > 0 && (
        <p className="mb-4 text-sm text-ink-soft">
          {groups.length} {groups.length === 1 ? "group" : "groups"} ·{" "}
          {planned.toLocaleString()} units planned · {packed} packed
        </p>
      )}

      {feasibility.length > 0 && (
        <section
          role="alert"
          className="mb-5 rounded-[--radius-card] border border-warn/30 bg-warn-soft p-4"
        >
          <h2 className="text-sm font-semibold text-warn">
            {feasibility.length} {feasibility.length === 1 ? "item is" : "items are"}{" "}
            over-allocated
          </h2>
          <p className="mt-1 text-sm text-ink-soft">
            More is planned across all groups than exists. Nothing is blocked —
            plans reserve no stock — but on the day the shelf will run out in the
            order groups arrive.
          </p>
          <ul className="mt-3 space-y-1.5">
            {feasibility.map((row) => (
              <li key={row.itemId} className="text-sm text-ink">
                <span className="tabular font-mono font-semibold">{row.code}</span>{" "}
                {row.name} — {row.plannedUnits} planned across {row.groupCount}{" "}
                {row.groupCount === 1 ? "group" : "groups"}, {row.totalQty} in stock{" "}
                <span className="font-medium text-warn">
                  (short {row.shortfall})
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="mb-6">
        <NewGroup />
      </div>

      {groups.length === 0 ? (
        <EmptyState
          title="No groups yet"
          detail="Create one per collecting group. Each needs a name, a lead SID from the directory, and its gender."
        />
      ) : (
        <ul className="space-y-2">
          {groups.map((group) => (
            <li key={group.id}>
              <Link
                href={`/groups/${group.id}`}
                className="block rounded-[--radius-card] border border-line bg-surface p-4 transition-colors hover:bg-surface-sunken"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium text-ink">{group.name}</p>
                    <p className="mt-0.5 text-sm text-ink-soft">
                      {group.leadName}{" "}
                      <span className="tabular font-mono text-ink-faint">
                        {group.leadSid}
                      </span>
                    </p>
                    <p className="mt-1 text-sm text-ink-soft">
                      {group.itemCount} {group.itemCount === 1 ? "item" : "items"} ·{" "}
                      {group.plannedUnits} units
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <span className="rounded-full border border-line bg-surface-sunken px-2.5 py-0.5 text-xs font-medium text-ink-soft">
                      {group.gender === "GENTS" ? "Gents" : "Ladies"}
                    </span>
                    {group.isPacked && (
                      <span className="rounded-full border border-ok/30 bg-ok-soft px-2.5 py-0.5 text-xs font-medium text-ok">
                        Packed
                      </span>
                    )}
                    {group.hasCollected && (
                      <span className="rounded-full border border-brand/30 bg-brand-soft px-2.5 py-0.5 text-xs font-medium text-brand">
                        Collected
                      </span>
                    )}
                  </div>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
