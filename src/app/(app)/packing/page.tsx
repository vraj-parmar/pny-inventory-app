import Link from "next/link";

import { EmptyState } from "@/components/states";
import { getPackingQueue } from "@/lib/services/packing";

/**
 * The packing queue.
 *
 * A TO-DO LIST, so it shows what is still to do and nothing else by default.
 * Packed crates are behind a filter rather than greyed out in place: a row that
 * cannot be actioned is one every packer reads, decides about and ignores, on
 * every visit, standing in a store room.
 *
 * Read on a phone, held in one hand, with the other hand in a crate. Rows are
 * big, the tap target is the whole row, and the only number that matters —
 * how many lines are counted — sits on the right where a thumb is not covering
 * it.
 */

export const metadata = { title: "Packing · PNY Inventory" };

interface SearchParams {
  event?: string;
  state?: string;
  q?: string;
}

export default async function PackingPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const state = params.state === "packed" || params.state === "all" ? params.state : "todo";

  const queue = await getPackingQueue({
    ...(params.event ? { eventId: params.event } : {}),
    state,
    ...(params.q ? { search: params.q } : {}),
  });

  const filtered = Boolean(params.event || params.q) || state !== "todo";

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 md:px-6 md:py-8">
      <header className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Packing</h1>
        <p className="mt-1 text-sm text-ink-soft">
          {queue.outstanding === 0
            ? "Every box is packed."
            : `${queue.outstanding} box${queue.outstanding === 1 ? "" : "es"} still to pack`}
        </p>
      </header>

      <form method="get" className="mb-5 space-y-2">
        <div className="flex flex-wrap gap-2">
          <select
            name="event"
            defaultValue={params.event ?? ""}
            aria-label="Filter by day"
            className="min-h-12 min-w-0 flex-1 rounded-control border border-line bg-surface px-3 text-base text-ink"
          >
            <option value="">Every day</option>
            {queue.events.map((event) => (
              <option key={event.id} value={event.id}>
                {event.name}
              </option>
            ))}
          </select>
          <select
            name="state"
            defaultValue={state}
            aria-label="Filter by packing state"
            className="min-h-12 rounded-control border border-line bg-surface px-3 text-base text-ink"
          >
            <option value="todo">Still to pack</option>
            <option value="packed">Packed</option>
            <option value="all">All</option>
          </select>
        </div>
        <div className="flex gap-2">
          <input
            name="q"
            defaultValue={params.q ?? ""}
            placeholder="Box, group or lead"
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
              href="/packing"
              className="flex min-h-12 items-center rounded-control border border-line px-4 text-sm font-medium text-ink-soft"
            >
              Clear
            </Link>
          )}
        </div>
      </form>

      {queue.rows.length === 0 ? (
        <EmptyState
          title={
            filtered
              ? "No boxes match those filters"
              : state === "todo"
                ? "Nothing left to pack"
                : "There are no boxes yet"
          }
          detail={
            filtered
              ? "Try clearing the filters."
              : state === "todo"
                ? "Every box for every day has been counted."
                : "Boxes are created in Setup, then packed here."
          }
        />
      ) : (
        <ul className="space-y-2">
          {queue.rows.map((row) => {
            const started = row.countedLines > 0 && row.countedLines < row.itemCount;
            return (
              <li key={row.boxId}>
                <Link
                  href={`/packing/${row.boxId}`}
                  className="flex min-h-16 items-center justify-between gap-3 rounded-card border border-line bg-surface p-4 hover:bg-surface-sunken"
                >
                  <div className="min-w-0">
                    <p className="text-base font-semibold text-ink">Box {row.label}</p>
                    <p className="truncate text-sm text-ink-soft">
                      {row.groupName ? `${row.groupName} · ` : ""}
                      {row.leadName}
                    </p>
                    <p className="text-sm text-ink-faint">
                      {row.eventName} · {row.itemCount} item
                      {row.itemCount === 1 ? "" : "s"}
                    </p>
                  </div>

                  {/* State in words, not a colour alone — this is read in bad
                      light by people who are not looking for a legend. */}
                  <span className="shrink-0 text-right">
                    {row.isPacked ? (
                      <span className="text-sm font-semibold text-ok">Packed</span>
                    ) : started ? (
                      <span className="tabular text-sm font-semibold text-warn">
                        {row.countedLines}/{row.itemCount} counted
                      </span>
                    ) : (
                      <span className="text-sm font-medium text-ink-faint">Not started</span>
                    )}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
