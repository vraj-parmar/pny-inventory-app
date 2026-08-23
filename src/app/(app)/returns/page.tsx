import Link from "next/link";
import { redirect } from "next/navigation";

import { PhoneReveal } from "@/components/phone-reveal";
import { EmptyState } from "@/components/states";
import { hasCapability } from "@/lib/capabilities";
import { describeDueDate } from "@/lib/dates";
import type { DueRow } from "@/lib/services/returns-due";
import { getItemsWithLoans, getReturnsDue } from "@/lib/services/returns-due";
import { requireUser } from "@/lib/service";

/**
 * Returns due (docs/09-flow-overdue.md).
 *
 * Every quantity here is STILL OWED. Someone who handed items back an hour ago
 * is not chased, even though the EoD check has not run and the stock is not yet
 * available — that is the whole point of the three quantity views.
 */

export const metadata = { title: "Returns due · PNY Inventory" };

export default async function ReturnsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; sid?: string; name?: string; itemId?: string }>;
}) {
  const params = await searchParams;
  const user = await requireUser();
  if (!hasCapability(user, "overdue.view")) redirect("/");

  const tab = params.tab === "upcoming" ? "upcoming" : "due";

  const [data, items] = await Promise.all([
    getReturnsDue({
      ...(params.sid ? { sid: params.sid } : {}),
      ...(params.name ? { name: params.name } : {}),
      ...(params.itemId ? { itemId: params.itemId } : {}),
    }),
    getItemsWithLoans(),
  ]);

  const filtersActive = Boolean(params.sid || params.name || params.itemId);
  const query = new URLSearchParams();
  if (params.sid) query.set("sid", params.sid);
  if (params.name) query.set("name", params.name);
  if (params.itemId) query.set("itemId", params.itemId);
  const qs = query.toString();

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 md:px-6 md:py-8">
      <header className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Returns due</h1>
        <p className="mt-1 text-sm text-ink-soft">
          What people still have to hand back. Anything already returned and
          waiting on an end-of-day check is not listed here.
        </p>
      </header>

      <div className="mb-5 flex gap-2">
        {(
          [
            ["due", `Overdue & today (${data.overdue.length + data.dueToday.length})`],
            ["upcoming", `Upcoming (${data.tomorrow.length + data.later.length})`],
          ] as const
        ).map(([value, label]) => (
          <Link
            key={value}
            href={`/returns?tab=${value}${qs ? `&${qs}` : ""}`}
            className={`min-h-11 flex-1 rounded-control border px-3 text-center text-sm font-medium leading-[2.75rem] ${
              tab === value
                ? "border-brand bg-brand-soft text-brand"
                : "border-line bg-surface text-ink-soft"
            }`}
          >
            {label}
          </Link>
        ))}
      </div>

      <details className="mb-5 rounded-card border border-line bg-surface p-4" open={filtersActive}>
        <summary className="cursor-pointer text-sm font-medium text-brand">
          Filters{filtersActive ? " (active)" : ""}
        </summary>
        <form method="get" className="mt-3 space-y-3">
          <input type="hidden" name="tab" value={tab} />
          <div className="grid gap-3 sm:grid-cols-3">
            <input
              name="sid"
              defaultValue={params.sid ?? ""}
              placeholder="SID"
              inputMode="numeric"
              className="min-h-12 rounded-control border border-line bg-surface px-3.5 text-base text-ink"
            />
            <input
              name="name"
              defaultValue={params.name ?? ""}
              placeholder="Name"
              className="min-h-12 rounded-control border border-line bg-surface px-3.5 text-base text-ink"
            />
            <select
              name="itemId"
              defaultValue={params.itemId ?? ""}
              className="min-h-12 rounded-control border border-line bg-surface px-3 text-base text-ink"
            >
              <option value="">Any item</option>
              {items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.code} — {item.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              className="min-h-11 rounded-control bg-ink px-4 text-sm font-medium text-white"
            >
              Apply
            </button>
            {filtersActive && (
              <Link
                href={`/returns?tab=${tab}`}
                className="flex min-h-11 items-center rounded-control border border-line px-4 text-sm font-medium text-ink-soft"
              >
                Clear
              </Link>
            )}
          </div>
        </form>
      </details>

      {tab === "due" ? (
        <>
          <Section
            title="Overdue"
            tone="danger"
            rows={data.overdue}
            today={data.today}
            empty="Nothing overdue."
          />
          <Section
            title="Due today"
            tone="warn"
            rows={data.dueToday}
            today={data.today}
            empty="Nothing due today."
          />
        </>
      ) : (
        <>
          <Section
            title="Tomorrow"
            tone="neutral"
            rows={data.tomorrow}
            today={data.today}
            empty="Nothing due tomorrow."
          />
          <Section
            title="Later"
            tone="neutral"
            rows={data.later}
            today={data.today}
            empty="Nothing due later."
          />
        </>
      )}
    </div>
  );
}

function Section({
  title,
  tone,
  rows,
  today,
  empty,
}: {
  title: string;
  tone: "danger" | "warn" | "neutral";
  rows: DueRow[];
  today: string;
  empty: string;
}) {
  const accent = {
    danger: "text-danger",
    warn: "text-warn",
    neutral: "text-ink",
  }[tone];

  return (
    <section className="mb-6">
      <h2 className={`mb-2 text-sm font-semibold ${accent}`}>
        {title} <span className="tabular text-ink-faint">({rows.length})</span>
      </h2>

      {rows.length === 0 ? (
        <EmptyState title={empty} />
      ) : (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li
              key={`${row.personId}-${row.itemId}-${row.dueDate}`}
              className={`rounded-card border bg-surface p-4 ${
                tone === "danger"
                  ? "border-danger/30"
                  : tone === "warn"
                    ? "border-warn/30"
                    : "border-line"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium text-ink">{row.personName}</p>
                  <p className="tabular text-sm text-ink-soft">SID {row.sid}</p>
                  {/* Chasing an overdue prop means asking for a BOX back, so
                      the box leads. A code and a name tell the person holding
                      it nothing about what to go and find. */}
                  {row.boxLabel && (
                    <p className="mt-1 text-sm font-semibold text-ink">Box {row.boxLabel}</p>
                  )}
                  <p className="mt-0.5 truncate text-sm text-ink-soft">
                    <span className="tabular font-mono font-semibold text-brand">
                      {row.code}
                    </span>{" "}
                    {row.itemName}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="tabular text-2xl font-semibold leading-none text-ink">
                    {row.stillOwed}
                  </p>
                  <p className="text-xs text-ink-faint">still owed</p>
                </div>
              </div>

              {/* Explains a reduced figure so it does not read as data loss. */}
              {row.awaitingEod > 0 && (
                <p className="mt-2 text-xs font-medium text-info">
                  {row.awaitingEod} handed back · awaiting end-of-day check
                </p>
              )}

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
                <span className={`text-sm font-medium ${accent}`}>
                  {describeDueDate(row.dueDate, today)}
                </span>
                <span className="flex flex-wrap items-center gap-2">
                  <PhoneReveal sid={row.sid} hasPhone={row.hasPhone} context="overdue" />
                  <Link
                    href="/desk/check-in"
                    className="min-h-9 rounded-control bg-brand px-3 text-xs font-medium leading-9 text-white"
                  >
                    Take it back
                  </Link>
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
