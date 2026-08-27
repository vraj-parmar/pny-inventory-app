import { EodLine } from "@/components/eod/eod-line";
import { EmptyState } from "@/components/states";
import { Card } from "@/components/ui/card";
import { getEodQueue } from "@/lib/services/eod";

/**
 * The end-of-day queue.
 *
 * A live list that gets cleared, not a report for a date. Everything on it is
 * stock nobody can lend until somebody has physically counted it, which is why
 * a line waiting over a day is flagged rather than merely sorted late.
 *
 * Ordered by box, then bag: the check is done on foot and that is the walk.
 */

export const metadata = { title: "End-of-day checks · PNY Inventory" };

export default async function EodPage() {
  const queue = await getEodQueue();

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 md:px-6 md:py-8">
      <header className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">End-of-day checks</h1>
        <p className="mt-1 text-sm text-ink-soft">
          {queue.awaitingCount === 0
            ? "Nothing waiting to be counted."
            : `${queue.awaitingCount} line${queue.awaitingCount === 1 ? "" : "s"} to count, in box order.`}
        </p>
      </header>

      {/* A capped list that does not say so is a queue that looks finished and
          is not. Oldest first, so what is hidden is the newest arrivals. */}
      {queue.truncated && (
        <Card tone="info" padding="sm" className="mb-4">
          <p className="text-sm font-medium text-ink">
            Showing the oldest {queue.lines.length} of {queue.totalOutstanding} lines.
          </p>
          <p className="mt-1 text-sm text-ink-soft">
            Count these and refresh — the rest will appear.
          </p>
        </Card>
      )}

      {queue.staleCount > 0 && (
        <Card tone="warn" padding="sm" className="mb-4">
          <p className="text-sm font-medium text-ink">
            {queue.staleCount} line{queue.staleCount === 1 ? " has" : "s have"} been waiting over a
            day.
          </p>
          <p className="mt-1 text-sm text-ink-soft">
            None of it can be lent again until it is counted, so it is stock sitting idle.
          </p>
        </Card>
      )}

      {queue.lines.length === 0 ? (
        <EmptyState
          title="Nothing to check"
          detail="Returns appear here once they have been handed in. Damaged and lost units skip the queue — there is nothing to count."
        />
      ) : (
        <ul className="space-y-3">
          {queue.lines.map((line) => (
            <EodLine key={line.lineId} line={line} />
          ))}
        </ul>
      )}
    </div>
  );
}
