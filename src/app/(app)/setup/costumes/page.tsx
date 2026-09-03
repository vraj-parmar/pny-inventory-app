import Link from "next/link";

import {
  CostumeAllocations,
  type CostumeOption,
} from "@/components/setup/costume-allocations";
import { EmptyState } from "@/components/states";
import { listCostumeAllocations } from "@/lib/services/costumes";
import { listItems } from "@/lib/services/items";

/**
 * Who is wearing what.
 *
 * The owner's most frequent change lives here: "this person needs costume 1 and
 * not 2 for Parade Day". Everything is editable in the row, because a row is
 * one PIECE and that is the unit anybody actually changes.
 *
 * A person may appear on several rows for one day. An outfit is often a costume
 * plus its jewellery plus a headpiece, each a separate catalogue item in its own
 * bag, so "their costume" is not always one thing. Change therefore acts on the
 * row it is on, never on the person.
 */

export const metadata = { title: "Costumes · PNY Inventory" };

interface SearchParams {
  event?: string;
  state?: string;
  q?: string;
}

/** Mirrors the box screen's states; a costume has no packing stage. */
const STATES = ["all", "uncollected", "collected"] as const;
type State = (typeof STATES)[number];

export default async function CostumesPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const state = (STATES as readonly string[]).includes(params.state ?? "")
    ? (params.state as State)
    : "all";

  const [list, items] = await Promise.all([
    listCostumeAllocations({
      ...(params.event ? { eventId: params.event } : {}),
      state,
      ...(params.q ? { search: params.q } : {}),
    }),
    listItems({ type: "COSTUME", sort: "code" }),
  ]);

  const costumes: CostumeOption[] = items.map((item) => ({
    code: item.code,
    name: item.name,
  }));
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
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Costumes</h1>
        <p className="mt-1 text-sm text-ink-soft">
          {list.total === 0
            ? "Nobody has a costume yet."
            : filtered
              ? /* `total` is the UNFILTERED count, so a filtered view must say
                   both numbers or the heading quietly contradicts the list
                   under it. */
                `${list.rows.length} of ${list.total} allocation${list.total === 1 ? "" : "s"}`
              : `${list.total} allocation${list.total === 1 ? "" : "s"} in total · a person may hold several pieces of one outfit`}
        </p>
      </header>

      <form method="get" className="mb-5 flex flex-wrap gap-2">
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
        {/* The whole point of this screen becoming a call list: narrow to the
            people who still have not come for their costume. */}
        <select
          name="state"
          defaultValue={state}
          aria-label="Filter by whether it has been collected"
          className="min-h-12 rounded-control border border-line bg-surface px-3 text-base text-ink"
        >
          <option value="all">Collected or not</option>
          <option value="uncollected">Not collected</option>
          <option value="collected">Collected</option>
        </select>
        <input
          name="q"
          defaultValue={params.q ?? ""}
          placeholder="Name, SID or costume"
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
            href="/setup/costumes"
            className="flex min-h-12 items-center rounded-control border border-line px-4 text-sm font-medium text-ink-soft"
          >
            Clear
          </Link>
        )}
      </form>

      <CostumeAllocations
        rows={list.rows}
        events={list.events}
        costumes={costumes}
        defaultEventId={params.event ?? ""}
      />

      {list.rows.length === 0 && (
        <div className="mt-5">
          <EmptyState
            title={filtered ? "Nobody matches those filters" : "No costumes allocated yet"}
            detail={
              filtered
                ? "Try clearing the filters."
                : "Allocate one above, or paste a whole sheet from Setup → Bulk paste."
            }
          />
        </div>
      )}
    </div>
  );
}
