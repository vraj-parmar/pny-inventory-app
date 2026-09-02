import Link from "next/link";

import { PhoneNumber } from "@/components/phone-number";

import { CreateBox } from "@/components/setup/create-box";
import { EmptyState } from "@/components/states";
import { listBoxes } from "@/lib/services/boxes";

/**
 * Every box, filterable.
 *
 * Unlike the packing queue this is NOT a to-do list — an admin looking for
 * "Box 12" needs to find it whatever state it is in, including collected. So
 * the default here is everything, and the filters narrow rather than reveal.
 *
 * A row is a link to the editor and nothing else. Editing a box means changing
 * its lead, its group and its contents together, which is a form, not something
 * to squeeze into a list row on a phone.
 */

export const metadata = { title: "Boxes · PNY Inventory" };

interface SearchParams {
  event?: string;
  state?: string;
  q?: string;
}

const STATES = ["all", "unpacked", "packed", "collected"] as const;
type State = (typeof STATES)[number];

export default async function BoxesPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const state = (STATES as readonly string[]).includes(params.state ?? "")
    ? (params.state as State)
    : "all";

  const list = await listBoxes({
    ...(params.event ? { eventId: params.event } : {}),
    state,
    ...(params.q ? { search: params.q } : {}),
  });

  const filtered = Boolean(params.event || params.q) || state !== "all";

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 md:px-6 md:py-8">
      <Link
        href="/setup"
        className="mb-4 inline-flex min-h-11 items-center text-sm font-medium text-ink-soft hover:text-ink"
      >
        ← Setup
      </Link>

      <header className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Boxes</h1>
        <p className="mt-1 text-sm text-ink-soft">
          {list.total === 0
            ? "No boxes yet."
            : filtered
              ? /* `total` is the UNFILTERED count, so a filtered view has to
                   say both numbers or the heading contradicts the list under
                   it. */
                `${list.rows.length} of ${list.total} box${list.total === 1 ? "" : "es"}`
              : `${list.total} box${list.total === 1 ? "" : "es"} in total`}
        </p>
      </header>

      <CreateBox events={list.events} />

      <form method="get" className="mb-5 space-y-2">
        <div className="flex flex-wrap gap-2">
          <select
            name="event"
            defaultValue={params.event ?? ""}
            aria-label="Filter by day"
            className="min-h-12 min-w-0 flex-1 rounded-control border border-line bg-surface px-3 text-base text-ink"
          >
            <option value="">Every day</option>
            {list.events.map((event) => (
              <option key={event.id} value={event.id}>
                {event.name}
              </option>
            ))}
          </select>
          <select
            name="state"
            defaultValue={state}
            aria-label="Filter by state"
            className="min-h-12 rounded-control border border-line bg-surface px-3 text-base text-ink"
          >
            <option value="all">Any state</option>
            <option value="unpacked">Not packed</option>
            <option value="packed">Packed</option>
            <option value="collected">Collected</option>
          </select>
        </div>
        <div className="flex gap-2">
          <input
            name="q"
            defaultValue={params.q ?? ""}
            placeholder="Box, group, lead name or SID"
            aria-label="Search"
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
              href="/setup/boxes"
              className="flex min-h-12 items-center rounded-control border border-line px-4 text-sm font-medium text-ink-soft"
            >
              Clear
            </Link>
          )}
        </div>
      </form>

      {list.rows.length === 0 ? (
        <EmptyState
          title={filtered ? "No boxes match those filters" : "No boxes yet"}
          detail={
            filtered
              ? "Try clearing the filters."
              : "Create one above, or paste a whole sheet from Setup → Bulk paste."
          }
        />
      ) : (
        <ul className="space-y-2">
          {list.rows.map((row) => (
            <li key={row.boxId} className="rounded-card border border-line bg-surface">
              <Link
                href={`/setup/boxes/${row.boxId}`}
                className="flex min-h-16 items-center justify-between gap-3 rounded-card p-4 hover:bg-surface-sunken"
              >
                <div className="min-w-0">
                  <p className="text-base font-semibold text-ink">Box {row.label}</p>
                  <p className="truncate text-sm text-ink-soft">
                    {row.groupName ? `${row.groupName} · ` : ""}
                    {row.leadName} · SID {row.leadSid}
                  </p>
                  <p className="tabular text-sm text-ink-faint">
                    {row.eventName} · {row.itemCount} item{row.itemCount === 1 ? "" : "s"} ·{" "}
                    {row.plannedUnits} unit{row.plannedUnits === 1 ? "" : "s"}
                  </p>
                </div>

                <span className="shrink-0 text-right text-sm font-semibold">
                  {row.isCollected ? (
                    <span className="text-ink-faint">Collected</span>
                  ) : row.isPacked ? (
                    <span className="text-ok">Packed</span>
                  ) : (
                    <span className="text-warn">Not packed</span>
                  )}
                </span>
              </Link>

              {/* OUTSIDE the Link — an anchor cannot contain another anchor,
                  and this one has to be tappable on its own. Only shown for a
                  box nobody has come for: once it is collected there is nothing
                  to chase. */}
              {!row.isCollected && (
                <div className="border-t border-line/70 px-4 pb-3">
                  <PhoneNumber phone={row.leadPhone} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
