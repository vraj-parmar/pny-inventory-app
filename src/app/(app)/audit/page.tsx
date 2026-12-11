import Link from "next/link";
import { notFound } from "next/navigation";

import { AuditRow } from "@/components/audit/audit-row";
import { EmptyState } from "@/components/states";
import type { AuditAction, AuditOutcome } from "@/generated/prisma/client";
import { hasCapability } from "@/lib/capabilities";
import { today } from "@/lib/dates";
import type { ActionGroup } from "@/lib/services/audit-view";
import {
  ACTION_GROUPS,
  ACTION_GROUP_LABELS,
  getAuditOverview,
  listAuditActors,
  searchAudit,
} from "@/lib/services/audit-view";
import { requireUser } from "@/lib/service";

/**
 * The audit log (FR-93, FR-95).
 *
 * NOT FOUND, NEVER FORBIDDEN. A 403 here would confirm the page exists to
 * somebody who should not know that it does — the audit area is not routed,
 * rendered or reachable for a non-auditor, and a wrong guess looks exactly like
 * a typo (docs/spec/12-access-control.md).
 *
 * Filters are plain GET fields, so every view is a shareable URL: "here is the
 * exact query I ran" is most of what makes an audit trail useful to a second
 * person.
 */

export const metadata = { title: "Audit · PNY Inventory" };

interface SearchParams {
  from?: string;
  to?: string;
  actor?: string;
  action?: string;
  group?: string;
  sid?: string;
  outcome?: string;
  q?: string;
  page?: string;
}

const ALL_ACTIONS = Object.values(ACTION_GROUPS).flat() as AuditAction[];

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const user = await requireUser();

  // The 404 that matters. `audit.view` is the isAuditor flag plus OWNER.
  if (!hasCapability(user, "audit.view")) notFound();

  const params = await searchParams;

  const group =
    params.group && params.group in ACTION_GROUPS
      ? (params.group as ActionGroup)
      : undefined;
  const action =
    params.action && ALL_ACTIONS.includes(params.action as AuditAction)
      ? (params.action as AuditAction)
      : undefined;
  const outcome = ["SUCCESS", "FAILURE", "DENIED"].includes(params.outcome ?? "")
    ? (params.outcome as AuditOutcome)
    : undefined;

  const filters = {
    ...(params.from ? { from: params.from } : {}),
    ...(params.to ? { to: params.to } : {}),
    ...(params.actor ? { actorUserId: params.actor } : {}),
    ...(action ? { action } : {}),
    ...(group ? { group } : {}),
    ...(params.sid ? { subjectSid: params.sid } : {}),
    ...(outcome ? { outcome } : {}),
    ...(params.q ? { q: params.q } : {}),
    page: Number.parseInt(params.page ?? "1", 10) || 1,
  };

  const [overview, result, actors] = await Promise.all([
    getAuditOverview(),
    searchAudit(filters),
    listAuditActors(),
  ]);

  const eventToday = today();
  const filtered = Object.keys(params).some(
    (key) => key !== "page" && params[key as keyof SearchParams],
  );

  const lastPage = Math.max(1, Math.ceil(result.total / result.pageSize));
  const from = result.total === 0 ? 0 : (result.page - 1) * result.pageSize + 1;
  const to = Math.min(result.page * result.pageSize, result.total);

  function pageHref(next: number): string {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (key !== "page" && value) search.set(key, value);
    }
    if (next > 1) search.set("page", String(next));
    const suffix = search.toString();
    return suffix === "" ? "/audit" : `/audit?${suffix}`;
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 md:px-6 md:py-8">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Audit</h1>
        <p className="mt-1 text-sm text-ink-soft">
          Everything that changed the database, every phone number revealed, and
          every permission breach. Append-only — entries cannot be edited or
          deleted, including by you.
        </p>
      </header>

      <section className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile
          href={`/audit?action=PHONE_REVEALED&from=${eventToday}&to=${eventToday}`}
          label="Phone reveals today"
          value={overview.phoneRevealsToday}
          tone={overview.phoneRevealsToday > 0 ? "warn" : "neutral"}
        />
        <Tile
          href={`/audit?outcome=DENIED&from=${eventToday}&to=${eventToday}`}
          label="Denied today"
          value={overview.deniedToday}
          tone={overview.deniedToday > 0 ? "danger" : "neutral"}
        />
        <Tile
          href={`/audit?from=${eventToday}&to=${eventToday}`}
          label="Entries today"
          value={overview.totalToday}
        />
        <Tile href="/audit" label="Entries in total" value={overview.total} />
      </section>

      {overview.byGroup.length > 0 && (
        <section className="mb-6">
          {/* The window is stated, not implied. These counts are bounded so the
              aggregates stay cheap as an append-only table grows, and a
              breakdown that quietly meant "last 30 days" while looking like
              all-time is the kind of number nobody checks and everybody
              believes. The totals above are still all-time. */}
          <h2 className="mb-2 text-sm font-semibold text-ink">
            By area <span className="font-normal text-ink-faint">· last 30 days</span>
          </h2>
          <div className="flex flex-wrap gap-2">
            {overview.byGroup.map((row) => (
              <Link
                key={row.group}
                href={`/audit?group=${row.group}`}
                className={`min-h-11 rounded-control border px-3.5 text-sm font-medium ${
                  group === row.group
                    ? "border-brand bg-brand-soft text-brand"
                    : "border-line bg-surface text-ink-soft"
                } flex items-center gap-1.5`}
              >
                {row.label}
                <span className="tabular text-ink-faint">{row.count}</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      <form method="get" className="mb-5 space-y-3">
        <input
          type="search"
          name="q"
          defaultValue={params.q ?? ""}
          placeholder="Search the summary text"
          aria-label="Search the audit log"
          className="min-h-12 w-full rounded-control border border-line bg-surface px-4 text-base text-ink placeholder:text-ink-faint"
        />

        <div className="flex flex-wrap gap-2">
          <Labelled label="From">
            <input type="date" name="from" defaultValue={params.from ?? ""} className={fieldClass} />
          </Labelled>
          <Labelled label="To">
            <input type="date" name="to" defaultValue={params.to ?? ""} className={fieldClass} />
          </Labelled>
          <Labelled label="Actor">
            <select name="actor" defaultValue={params.actor ?? ""} className={fieldClass}>
              <option value="">Anyone</option>
              {actors.map((actor) => (
                <option key={actor.id} value={actor.id}>
                  {actor.email}
                </option>
              ))}
            </select>
          </Labelled>
          <Labelled label="Area">
            <select name="group" defaultValue={group ?? ""} className={fieldClass}>
              <option value="">All areas</option>
              {(Object.keys(ACTION_GROUPS) as ActionGroup[]).map((key) => (
                <option key={key} value={key}>
                  {ACTION_GROUP_LABELS[key]}
                </option>
              ))}
            </select>
          </Labelled>
          <Labelled label="Outcome">
            <select name="outcome" defaultValue={outcome ?? ""} className={fieldClass}>
              <option value="">Any outcome</option>
              <option value="SUCCESS">Success</option>
              <option value="DENIED">Denied</option>
              <option value="FAILURE">Failure</option>
            </select>
          </Labelled>
          <Labelled label="Subject SID">
            <input
              name="sid"
              defaultValue={params.sid ?? ""}
              inputMode="numeric"
              className={fieldClass}
            />
          </Labelled>

          {/* Preserved across a filter change, or narrowing would silently
              drop the action someone clicked in from. */}
          {action && <input type="hidden" name="action" value={action} />}

          <button
            type="submit"
            className="min-h-11 rounded-control bg-ink px-4 text-sm font-medium text-white"
          >
            Apply
          </button>

          {filtered && (
            <Link
              href="/audit"
              className="flex min-h-11 items-center rounded-control border border-line px-4 text-sm font-medium text-ink-soft"
            >
              Clear
            </Link>
          )}
        </div>
      </form>

      {action && (
        <p className="mb-3 text-sm text-ink-soft">
          Filtered to <span className="font-mono font-medium text-ink">{action}</span>
        </p>
      )}

      <p className="mb-3 text-sm text-ink-soft">
        {result.total === 0
          ? "No entries match"
          : `Showing ${from.toLocaleString()}–${to.toLocaleString()} of ${result.total.toLocaleString()}`}
      </p>

      {result.entries.length === 0 ? (
        <EmptyState
          title={filtered ? "Nothing matches those filters" : "Nothing logged yet"}
          detail={
            filtered
              ? "Try widening the date range, or clear the filters."
              : "Entries appear as soon as anything changes the database."
          }
        />
      ) : (
        <ul className="space-y-2">
          {result.entries.map((entry) => (
            <AuditRow key={entry.id} entry={entry} />
          ))}
        </ul>
      )}

      {lastPage > 1 && (
        <nav
          aria-label="Audit pages"
          className="mt-5 flex items-center justify-between gap-3"
        >
          {result.page > 1 ? (
            <Link href={pageHref(result.page - 1)} className={pagerClass}>
              Previous
            </Link>
          ) : (
            <span />
          )}
          <span className="text-sm text-ink-soft">
            Page {result.page.toLocaleString()} of {lastPage.toLocaleString()}
          </span>
          {result.page < lastPage ? (
            <Link href={pageHref(result.page + 1)} className={pagerClass}>
              Next
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  );
}

const fieldClass =
  "min-h-11 rounded-control border border-line bg-surface px-3 text-sm text-ink";

const pagerClass =
  "flex min-h-11 items-center rounded-control border border-line px-4 text-sm font-medium text-ink";

function Labelled({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-medium text-ink-soft">{label}</span>
      {children}
    </label>
  );
}

function Tile({
  href,
  label,
  value,
  tone = "neutral",
}: {
  href: string;
  label: string;
  value: number;
  tone?: "neutral" | "warn" | "danger";
}) {
  const tones = {
    neutral: "border-line bg-surface text-ink",
    warn: "border-warn/30 bg-warn-soft text-warn",
    danger: "border-danger/30 bg-danger-soft text-danger",
  } as const;

  return (
    <Link
      href={href}
      className={`block rounded-card border p-4 transition-colors ${tones[tone]}`}
    >
      <p className="tabular text-2xl font-semibold">{value.toLocaleString()}</p>
      <p className="mt-0.5 text-sm text-ink-soft">{label}</p>
    </Link>
  );
}
