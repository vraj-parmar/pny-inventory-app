import { redirect } from "next/navigation";

import { EodLine } from "@/components/eod/eod-line";
import { EmptyState } from "@/components/states";
import { hasCapability } from "@/lib/capabilities";
import { getEodQueue } from "@/lib/services/eod";
import { requireUser } from "@/lib/service";

/**
 * The end-of-day queue (docs/08-flow-eod-checks.md).
 *
 * A LIVE queue, not a nightly batch: returns arrive here the moment they are
 * submitted, and verifying is the only thing that puts stock back on the shelf.
 * Waiting until evening keeps a costume unlendable for a whole day of a
 * two-week event.
 */

export const metadata = { title: "End-of-day checks · PNY Inventory" };

export default async function EodPage() {
  const user = await requireUser();
  if (!hasCapability(user, "eod.verify")) redirect("/");

  const queue = await getEodQueue();

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 md:px-6 md:py-8">
      <header className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">
          End-of-day checks
        </h1>
        <p className="mt-1 text-sm text-ink-soft">
          Count what came back. Nothing returns to available stock until it is
          verified here.
        </p>
      </header>

      {queue.awaitingCount > 0 && (
        <div className="mb-5 grid grid-cols-2 gap-2">
          <div className="rounded-[--radius-control] border border-line bg-surface p-3 text-center">
            <p className="tabular text-2xl font-semibold text-ink">
              {queue.awaitingCount}
            </p>
            <p className="text-xs text-ink-soft">to check</p>
          </div>
          <div
            className={`rounded-[--radius-control] border p-3 text-center ${
              queue.staleCount > 0
                ? "border-warn/40 bg-warn-soft"
                : "border-line bg-surface"
            }`}
          >
            <p
              className={`tabular text-2xl font-semibold ${
                queue.staleCount > 0 ? "text-warn" : "text-ink-faint"
              }`}
            >
              {queue.staleCount}
            </p>
            <p className="text-xs text-ink-soft">waiting over a day</p>
          </div>
        </div>
      )}

      {queue.staleCount > 0 && (
        <p className="mb-4 rounded-[--radius-card] border border-warn/30 bg-warn-soft p-4 text-sm text-warn">
          {queue.staleCount} return{queue.staleCount === 1 ? " has" : "s have"} been
          waiting more than a day. Until they are checked, that stock cannot be
          lent to anyone.
        </p>
      )}

      {queue.lines.length === 0 ? (
        <EmptyState
          title="Nothing to check"
          detail="Every return has been verified. Anything checked in from now on appears here straight away."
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
