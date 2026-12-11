import Link from "next/link";

import { PhoneNumber } from "@/components/phone-number";
import { hasCapability } from "@/lib/capabilities";
import { requireUser } from "@/lib/service";
import { EmptyState } from "@/components/states";
import { getStillOwed, type OwedRow } from "@/lib/services/owed";
import { formatDay } from "@/lib/dates";

/**
 * Who still owes what.
 *
 * Grouped by URGENCY, not by person or item: everything here is a conversation
 * somebody has to have, and the only question that orders them is how late it
 * is. Overdue first, and the rest collapsed underneath so the top of the screen
 * is the work.
 *
 * Each row is a BOX, because that is the conversation. "You still have Box 903"
 * is actionable; "you still have four of P-003" is a puzzle for the person
 * holding it.
 */

export const metadata = { title: "Still owed · PNY Inventory" };

interface SearchParams {
  sid?: string;
  name?: string;
}

export default async function OwedPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  // `getStillOwed` already gates on overdue.view; this only decides whether to
  // OFFER the download, and the route re-checks it properly.
  const actor = await requireUser();
  const canExport = hasCapability(actor, "overdue.export");

  const owed = await getStillOwed({
    ...(params.sid ? { sid: params.sid } : {}),
    ...(params.name ? { name: params.name } : {}),
  });

  const filtered = Boolean(params.sid || params.name);
  const nothing =
    owed.overdue.length + owed.dueToday.length + owed.tomorrow.length + owed.later.length === 0;

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 md:px-6 md:py-8">
      <header className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Still owed</h1>
        <p className="mt-1 text-sm text-ink-soft">
          {nothing
            ? "Nothing is out."
            : `${owed.totalUnits} unit${owed.totalUnits === 1 ? "" : "s"} out · today is ${formatDay(owed.today)}`}
        </p>
      </header>

      <form method="get" className="mb-5 flex flex-wrap gap-2">
        <input
          name="sid"
          defaultValue={params.sid ?? ""}
          inputMode="numeric"
          placeholder="SID"
          aria-label="Filter by SID"
          className="tabular min-h-12 w-32 rounded-control border border-line bg-surface px-3.5 text-base text-ink"
        />
        <input
          name="name"
          defaultValue={params.name ?? ""}
          placeholder="Name"
          aria-label="Filter by name"
          className="min-h-12 min-w-0 flex-1 rounded-control border border-line bg-surface px-3.5 text-base text-ink"
        />
        <button
          type="submit"
          className="min-h-12 rounded-control bg-ink px-4 text-sm font-medium text-white"
        >
          Filter
        </button>
        {filtered && (
          <Link
            href="/owed"
            className="flex min-h-12 items-center rounded-control border border-line px-4 text-sm font-medium text-ink-soft"
          >
            Clear
          </Link>
        )}
      </form>

      {/* Carries the CURRENT filters, so the file matches the screen rather
          than quietly exporting more than the person is looking at. A plain
          link, not a button: it is a download, and the browser should treat it
          as one. */}
      {canExport && !nothing && (
        <div className="mb-5">
          <a
            href={`/owed/export${
              filtered
                ? `?${new URLSearchParams({
                    ...(params.sid ? { sid: params.sid } : {}),
                    ...(params.name ? { name: params.name } : {}),
                  }).toString()}`
                : ""
            }`}
            className="inline-flex min-h-12 items-center rounded-control border border-line bg-surface px-4 text-sm font-medium text-brand hover:bg-surface-sunken"
          >
            Export to Excel{filtered ? " (filtered)" : ""}
          </a>
        </div>
      )}

      {nothing ? (
        <EmptyState
          title={filtered ? "Nobody matches those filters" : "Nothing is out"}
          detail={
            filtered
              ? "Try clearing the filters."
              : "Everything that has gone out has come back and been checked."
          }
        />
      ) : (
        <div className="space-y-6">
          <Section title="Overdue" rows={owed.overdue} tone="danger" />
          <Section title="Due today" rows={owed.dueToday} tone="warn" />
          <Section title="Due tomorrow" rows={owed.tomorrow} tone="plain" />
          <Section title="Later" rows={owed.later} tone="plain" />
        </div>
      )}
    </div>
  );
}

function Section({
  title,
  rows,
  tone,
}: {
  title: string;
  rows: OwedRow[];
  tone: "danger" | "warn" | "plain";
}) {
  if (rows.length === 0) return null;

  return (
    <section>
      <h2
        className={`mb-2 text-xs font-semibold uppercase tracking-wide ${
          tone === "danger" ? "text-danger" : tone === "warn" ? "text-warn" : "text-ink-faint"
        }`}
      >
        {title} · {rows.length}
      </h2>

      <ul className="space-y-2">
        {rows.map((row) => (
          <li
            key={`${row.personId}-${row.boxId ?? "loose"}`}
            className={`rounded-card border p-4 ${
              tone === "danger"
                ? "border-danger/40 bg-danger-soft"
                : tone === "warn"
                  ? "border-warn/40 bg-warn-soft"
                  : "border-line bg-surface"
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Link
                  href={`/person/${encodeURIComponent(row.sid)}`}
                  className="text-base font-semibold text-ink underline-offset-2 hover:underline"
                >
                  {row.personName}
                </Link>
                <p className="tabular text-sm text-ink-soft">SID {row.sid}</p>

                <p className="mt-1 text-base font-semibold text-ink">
                  {row.boxId ? `Box ${row.boxLabel}` : "Costumes and extras"}
                </p>
                <p className="text-sm text-ink-soft">
                  {row.eventName ? `${row.eventName} · ` : ""}
                  {row.lines.length} item{row.lines.length === 1 ? "" : "s"} · due {formatDay(row.dueDate)}
                  {row.daysOverdue > 0 &&
                    ` · ${row.daysOverdue} day${row.daysOverdue === 1 ? "" : "s"} late`}
                </p>
              </div>

              <p className="tabular shrink-0 text-2xl font-semibold leading-none text-ink">
                {row.units}
              </p>
            </div>

            <details className="mt-2">
              <summary className="cursor-pointer py-1 text-sm text-ink-faint">
                What is still out
              </summary>
              <ul className="mt-1 space-y-0.5 text-sm">
                {row.lines.map((line) => (
                  <li key={line.itemId} className="flex justify-between gap-3">
                    <span className="text-ink">
                      <span className="tabular font-mono text-ink-faint">{line.code}</span>{" "}
                      {line.name}
                    </span>
                    <span className="tabular shrink-0 text-ink-soft">×{line.stillOwed}</span>
                  </li>
                ))}
              </ul>
            </details>

            {/* A tel: link, because chasing somebody on a phone should be one
                tap and that is the only action this screen offers. */}
            <div className="mt-2 border-t border-line/70 pt-2">
              <PhoneNumber phone={row.phone} />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
