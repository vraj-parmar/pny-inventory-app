import { ListSkeleton } from "@/components/states";

/**
 * What a page looks like while its data is still on the wire (NFR-11).
 *
 * This exists because without a `loading.tsx` an App Router navigation blocks
 * on the server **with the previous page still on screen** — no spinner, no
 * change, nothing. At the latency this app runs at that does not read as slow,
 * it reads as broken, and the volunteer taps again.
 *
 * The shapes deliberately match the real thing — a heading, a line of context,
 * then rows — so the page does not jump when the data lands. A centred spinner
 * would be less work and worse: it discards the layout, then rebuilds it.
 *
 * `role="status"` announces the wait to a screen reader; the boxes themselves
 * are `aria-hidden` because their shape means nothing without sight.
 */
export function PageSkeleton({
  rows = 6,
  tiles = 0,
}: {
  rows?: number;
  /** Render this many stat tiles above the rows, for dashboard-shaped pages. */
  tiles?: number;
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      className="mx-auto max-w-5xl px-4 py-6 md:px-6 md:py-8"
    >
      <span className="sr-only">Loading…</span>

      <div aria-hidden="true" className="mb-6">
        <div className="h-8 w-48 animate-pulse rounded-control bg-surface-sunken" />
        <div className="mt-2 h-4 w-64 animate-pulse rounded-control bg-surface-sunken" />
      </div>

      {tiles > 0 && (
        <div
          aria-hidden="true"
          className="mb-8 grid grid-cols-2 gap-3 md:grid-cols-3"
        >
          {Array.from({ length: tiles }, (_, index) => (
            <div
              key={index}
              className="h-24 animate-pulse rounded-card border border-line bg-surface"
            />
          ))}
        </div>
      )}

      {rows > 0 && <ListSkeleton rows={rows} />}
    </div>
  );
}
