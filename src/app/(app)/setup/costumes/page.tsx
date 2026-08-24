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
 * not 2 for Parade Day". Everything is editable in the row, because one
 * costume per person per day means a row is the whole record.
 */

export const metadata = { title: "Costumes · PNY Inventory" };

interface SearchParams {
  event?: string;
  q?: string;
}

export default async function CostumesPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;

  const [list, items] = await Promise.all([
    listCostumeAllocations({
      ...(params.event ? { eventId: params.event } : {}),
      ...(params.q ? { search: params.q } : {}),
    }),
    listItems({ type: "COSTUME", sort: "code" }),
  ]);

  const costumes: CostumeOption[] = items.map((item) => ({
    code: item.code,
    name: item.name,
  }));
  const filtered = Boolean(params.event || params.q);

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
            : `${list.total} allocation${list.total === 1 ? "" : "s"} in total · one person, one costume, per day`}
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
