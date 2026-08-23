import Link from "next/link";
import { redirect } from "next/navigation";

import { EmptyState } from "@/components/states";
import { Chip } from "@/components/status-chip";
import { IssueTemporarySid, RetireTemporary } from "@/components/temporary-person";
import { listTemporaryPeople } from "@/lib/services/people";
import type { Gender } from "@/generated/prisma/client";
import { hasCapability } from "@/lib/capabilities";
import { browseDirectory } from "@/lib/services/people";
import { requireUser } from "@/lib/service";

/**
 * The directory (FR-12).
 *
 * Read-only on purpose. The supplied file is authoritative: nobody is added,
 * renamed or removed here, because a person invented at a screen is a person
 * who cannot be reconciled against the roster afterwards. Corrections go
 * through a re-import.
 *
 * Filters are plain GET fields, so every view is a shareable URL and the whole
 * page works without JavaScript. The one exception is the phone reveal, which
 * must be an explicit, audited action.
 */

export const metadata = { title: "People · PNY Inventory" };

interface SearchParams {
  q?: string;
  gender?: string;
  page?: string;
}

export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const user = await requireUser();
  if (!hasCapability(user, "person.lookup")) redirect("/");

  const gender = (params.gender === "GENTS" || params.gender === "LADIES"
    ? params.gender
    : "ALL") as Gender | "ALL";
  const page = Number.parseInt(params.page ?? "1", 10) || 1;
  const query = params.q ?? "";

  const canIssue = hasCapability(user, "person.createTemporary");

  const [directory, temporary] = await Promise.all([
    browseDirectory({ query, gender, page }),
    canIssue ? listTemporaryPeople() : Promise.resolve([]),
  ]);

  const activeTemporary = temporary.filter((p) => p.isActive);

  const lastPage = Math.max(1, Math.ceil(directory.total / directory.pageSize));
  const from = directory.total === 0 ? 0 : (directory.page - 1) * directory.pageSize + 1;
  const to = Math.min(directory.page * directory.pageSize, directory.total);
  const filtered = query.trim() !== "" || gender !== "ALL";

  /** Keeps the current filters when only the page changes. */
  function pageHref(next: number): string {
    const search = new URLSearchParams();
    if (query.trim() !== "") search.set("q", query);
    if (gender !== "ALL") search.set("gender", gender);
    if (next > 1) search.set("page", String(next));
    const suffix = search.toString();
    return suffix === "" ? "/people" : `/people?${suffix}`;
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 md:px-6 md:py-8">
      <header className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Directory</h1>
        <p className="mt-1 text-sm text-ink-soft">
          Everyone who may collect. This list is read-only — an SID that is not
          here cannot check anything out, and the fix is a re-import, never an
          entry at the desk.
        </p>
      </header>

      <form method="get" className="mb-5 space-y-3">
        <input
          type="search"
          name="q"
          defaultValue={query}
          placeholder="Search SID or name"
          aria-label="Search the directory"
          className="min-h-12 w-full rounded-control border border-line bg-surface px-4 text-base text-ink placeholder:text-ink-faint"
        />

        <div className="flex flex-wrap gap-2">
          {/* Only worth offering to someone who can see both. */}
          {directory.visible.length > 1 && (
            <label className="flex items-center">
              <span className="sr-only">Gender</span>
              <select
                name="gender"
                defaultValue={gender}
                className="min-h-11 rounded-control border border-line bg-surface px-3 text-sm text-ink"
              >
                <option value="ALL">Everyone</option>
                <option value="GENTS">Gents</option>
                <option value="LADIES">Ladies</option>
              </select>
            </label>
          )}

          <button
            type="submit"
            className="min-h-11 rounded-control bg-ink px-4 text-sm font-medium text-white"
          >
            Search
          </button>

          {filtered && (
            <Link
              href="/people"
              className="flex min-h-11 items-center rounded-control border border-line px-4 text-sm font-medium text-ink-soft"
            >
              Clear
            </Link>
          )}
        </div>
      </form>

      <p className="mb-3 text-sm text-ink-soft">
        {directory.total === 0
          ? "No matches"
          : `Showing ${from.toLocaleString()}–${to.toLocaleString()} of ${directory.total.toLocaleString()}`}
        {directory.visible.length === 1 && (
          <span className="text-ink-faint">
            {" "}
            · your access covers{" "}
            {directory.visible[0] === "GENTS" ? "gents" : "ladies"} only
          </span>
        )}
      </p>

      {directory.people.length === 0 ? (
        <EmptyState
          title={filtered ? "Nobody matches that" : "The directory is empty"}
          detail={
            filtered
              ? "Check the spelling, or search by SID instead. Only people in the imported file appear here."
              : "Import the directory file to load the people who may collect."
          }
          {...(filtered ? {} : { action: { href: "/admin/import", label: "Go to import" } })}
        />
      ) : (
        <ul className="space-y-2">
          {directory.people.map((person) => (
            <li
              key={person.id}
              className="rounded-card border border-line bg-surface p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                <div className="min-w-0">
                  <p className="font-medium text-ink">
                    {person.fullName}
                    {person.isTemporary && (
                      <span className="ml-2 rounded-full border border-warn/30 bg-warn-soft px-2 py-0.5 text-xs font-medium text-warn">
                        Temporary
                      </span>
                    )}
                    {!person.isActive && (
                      <span className="ml-2 rounded-full border border-danger/30 bg-danger-soft px-2 py-0.5 text-xs font-medium text-danger">
                        Inactive
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 text-sm text-ink-soft">
                    <span className="tabular font-mono">{person.sid}</span>
                    <span className="text-ink-faint">
                      {" · "}
                      {person.gender === "GENTS" ? "Gents" : "Ladies"}
                    </span>
                  </p>
                  {person.outstandingItems > 0 && (
                    <p className="mt-1.5 text-sm font-medium text-warn">
                      {person.outstandingItems}{" "}
                      {person.outstandingItems === 1 ? "item" : "items"} still out
                    </p>
                  )}
                </div>

                {/*
                  The directory says WHETHER there is a number, never what it is.
                
                  Deliberately different from the desk and the chase list, which both
                  show it outright. Those are one person at a time, for a reason that
                  is on screen. This is about 50,000 people, twenty-five at a time, with no
                  reason attached — a list of every number in the directory that
                  somebody can page through is a contact export with a search box, and
                  no access tier makes that a thing worth building.
                */}
                <span className="shrink-0 text-xs text-ink-faint">
                  {person.hasPhone ? "Number on record" : "No number"}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}

      {lastPage > 1 && (
        <nav
          aria-label="Directory pages"
          className="mt-5 flex items-center justify-between gap-3"
        >
          {directory.page > 1 ? (
            <Link
              href={pageHref(directory.page - 1)}
              className="flex min-h-11 items-center rounded-control border border-line px-4 text-sm font-medium text-ink"
            >
              Previous
            </Link>
          ) : (
            <span />
          )}

          <span className="text-sm text-ink-soft">
            Page {directory.page.toLocaleString()} of {lastPage.toLocaleString()}
          </span>

          {directory.page < lastPage ? (
            <Link
              href={pageHref(directory.page + 1)}
              className="flex min-h-11 items-center rounded-control border border-line px-4 text-sm font-medium text-ink"
            >
              Next
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}

      {/* THE EXCEPTION, kept next to the rule it excepts. A temporary ID is a
          hole in "the directory is authoritative", so it belongs on the same
          screen as the directory rather than behind its own nav entry, where
          nobody reviewing who can collect would think to look. */}
      {canIssue && (
        <section className="mt-8 border-t border-line pt-6">
          <h2 className="text-lg font-semibold text-ink">Temporary IDs</h2>
          <p className="mt-1 text-sm text-ink-soft">
            For somebody who turns up without a member ID. The directory is
            still the authority — this is an exception, and every one is recorded
            with a reason so it can be matched to a real record afterwards.
          </p>

          <div className="mt-4">
            <IssueTemporarySid />
          </div>

          {activeTemporary.length > 0 && (
            <>
              <h3 className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-ink-faint">
                Issued and still active · {activeTemporary.length}
              </h3>
              <ul className="space-y-2">
                {activeTemporary.map((person) => (
                  <li
                    key={person.id}
                    className="flex flex-wrap items-start justify-between gap-3 rounded-card border border-line bg-surface p-4"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-ink">
                        {person.firstName} {person.surname}
                      </p>
                      <p className="tabular text-sm text-ink-soft">
                        SID {person.sid} · {person.gender === "GENTS" ? "Gents" : "Ladies"}
                      </p>
                      {person.outstandingItems > 0 && (
                        <Chip tone="warn">
                          Holding {person.outstandingItems} item
                          {person.outstandingItems === 1 ? "" : "s"}
                        </Chip>
                      )}
                    </div>
                    {/* Refused while they still hold something: hiding somebody
                        mid-loan loses the loan along with them. The service
                        enforces that; this is the affordance. */}
                    <RetireTemporary person={person} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}
    </div>
  );
}
