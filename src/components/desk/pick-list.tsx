"use client";

import { useEffect, useState, useTransition } from "react";

import {
  cancelCheckoutAction,
  completeCheckoutAction,
} from "@/app/(app)/desk/check-out/actions";
import type { PickList as PickListData } from "@/lib/services/checkout";

/**
 * The pick-list (FR-19 to FR-22).
 *
 * The volunteer's working document while they walk the tent, not a
 * confirmation toast. It stays on screen, is sorted into a walking order by the
 * server, and can be ticked off item by item.
 *
 * Tick state is kept in localStorage keyed by transaction id, so a locked phone
 * or an accidental refresh mid-walk does not lose progress. The LIST itself
 * always comes from the server — the ticks are the only local state, and losing
 * them is recoverable by looking in the box.
 */
const tickKey = (transactionId: string) => `pny.picklist.${transactionId}`;

export function PickList({
  pickList,
  onDone,
}: {
  pickList: PickListData;
  onDone: () => void;
}) {
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(tickKey(pickList.transactionId));
      if (stored) setTicked(new Set(JSON.parse(stored) as string[]));
    } catch {
      // A corrupt or unavailable store just means starting the walk unticked.
    }
  }, [pickList.transactionId]);

  const toggle = (itemId: string) => {
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      try {
        window.localStorage.setItem(
          tickKey(pickList.transactionId),
          JSON.stringify([...next]),
        );
      } catch {
        // Non-fatal: ticking still works for this session.
      }
      return next;
    });
  };

  const clearTicks = () => {
    try {
      window.localStorage.removeItem(tickKey(pickList.transactionId));
    } catch {
      /* ignore */
    }
  };

  const complete = () =>
    startTransition(async () => {
      const result = await completeCheckoutAction(pickList.transactionId);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      clearTicks();
      onDone();
    });

  const cancel = () =>
    startTransition(async () => {
      const result = await cancelCheckoutAction(pickList.transactionId, reason);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      clearTicks();
      onDone();
    });

  const allTicked = pickList.lines.every((line) => ticked.has(line.itemId));
  const totalUnits = pickList.lines.reduce((sum, line) => sum + line.qty, 0);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-canvas">
      <header className="border-b border-line bg-surface px-4 py-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-brand">
          Fetch these from storage
        </p>
        <h2 className="mt-0.5 text-xl font-semibold text-ink">
          {pickList.personName}
        </h2>
        <p className="tabular mt-0.5 text-sm text-ink-soft">
          SID {pickList.personSid} · {totalUnits} unit{totalUnits === 1 ? "" : "s"} ·{" "}
          <span className={allTicked ? "font-semibold text-ok" : ""}>
            {ticked.size} of {pickList.lines.length} found
          </span>
        </p>
      </header>

      <ol className="flex-1 space-y-2 overflow-y-auto p-4">
        {pickList.lines.map((line, index) => {
          const done = ticked.has(line.itemId);
          return (
            <li key={line.itemId}>
              <button
                type="button"
                onClick={() => toggle(line.itemId)}
                className={`flex w-full items-center gap-3 rounded-card border p-4 text-left transition-colors ${
                  done ? "border-ok bg-ok-soft" : "border-line bg-surface"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 text-sm font-bold ${
                    done ? "border-ok bg-ok text-white" : "border-line-strong text-ink-faint"
                  }`}
                >
                  {done ? "✓" : index + 1}
                </span>

                <span className="min-w-0 flex-1">
                  <span className="tabular block font-mono text-sm font-semibold text-brand">
                    {line.code}
                  </span>
                  <span
                    className={`block truncate font-medium ${done ? "text-ink-soft line-through" : "text-ink"}`}
                  >
                    {line.name}
                  </span>
                  <WhereToFindIt boxes={line.boxes} bags={line.bags} />
                </span>

                <span className="tabular shrink-0 text-2xl font-semibold text-ink">
                  ×{line.qty}
                </span>

                <span className="sr-only">{done ? "Found" : "Not found yet"}</span>
              </button>
            </li>
          );
        })}
      </ol>

      <footer className="space-y-3 border-t border-line bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        {error && (
          <p role="alert" className="text-sm font-medium text-danger">
            {error}
          </p>
        )}

        {cancelling ? (
          <div className="space-y-3">
            <label className="block">
              <span className="text-sm font-medium text-ink">
                Why is this being cancelled?
              </span>
              <input
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="e.g. item not on the shelf"
                className="mt-1 min-h-12 w-full rounded-control border border-line bg-surface px-3.5 text-base text-ink"
              />
            </label>
            <p className="text-sm text-ink-soft">
              The stock goes back to available and nothing is handed over.
            </p>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={cancel}
                disabled={pending}
                className="min-h-12 flex-1 rounded-control bg-danger px-4 text-base font-semibold text-white disabled:opacity-60"
              >
                {pending ? "Cancelling…" : "Cancel this check-out"}
              </button>
              <button
                type="button"
                onClick={() => setCancelling(false)}
                className="min-h-12 rounded-control border border-line px-4 text-base font-medium text-ink-soft"
              >
                Keep it
              </button>
            </div>
          </div>
        ) : confirming ? (
          <div className="space-y-3">
            <p className="text-base font-medium text-ink">
              Confirm all {pickList.lines.length} items were handed to{" "}
              {pickList.personName}?
            </p>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={complete}
                disabled={pending}
                className="min-h-14 flex-1 rounded-control bg-ok px-5 text-base font-semibold text-white disabled:opacity-60"
              >
                {pending ? "Finishing…" : "Yes, handed over"}
              </button>
              <button
                type="button"
                onClick={() => setConfirming(false)}
                className="min-h-14 rounded-control border border-line px-4 text-base font-medium text-ink-soft"
              >
                Not yet
              </button>
            </div>
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setConfirming(true)}
              disabled={!allTicked || error !== null}
              className="min-h-14 w-full rounded-control bg-brand px-5 text-base font-semibold text-white disabled:opacity-50"
            >
              {allTicked
                ? "All found — hand over"
                : `${pickList.lines.length - ticked.size} still to find`}
            </button>
            <button
              type="button"
              onClick={() => setCancelling(true)}
              className="min-h-11 w-full text-sm font-medium text-ink-faint"
            >
              Something is missing — cancel this check-out
            </button>
          </>
        )}
      </footer>
    </div>
  );
}

/**
 * Where to go and get it.
 *
 * This is the whole navigation system now — there are no shelf locations, so a
 * volunteer holding this list finds a prop by its box and a costume by its bag.
 * Rendered large and dark rather than as a muted caption, because on this
 * screen it is the instruction, not metadata.
 *
 * BOXES AND BAGS JOIN DIFFERENTLY, and the difference is not cosmetic. Two
 * boxes means this line is split across both and the volunteer has to open
 * each; two bags means the costume is stocked in either and one trip will do.
 * Joining both with the same "·" tells somebody carrying a queue to make a
 * second walk they did not need.
 */
function WhereToFindIt({ boxes, bags }: { boxes: string[]; bags: string[] }) {
  if (boxes.length === 0 && bags.length === 0) {
    return (
      <span className="mt-0.5 block text-sm font-medium text-warn">
        Not in a box or bag — ask
      </span>
    );
  }

  const parts: string[] = [];
  if (boxes.length > 0) parts.push(boxes.map((label) => `Box ${label}`).join(" · "));
  if (bags.length > 0) parts.push(bags.map((label) => `Bag ${label}`).join(" or "));

  return (
    <span className="mt-0.5 block text-base font-semibold text-ink">{parts.join(" · ")}</span>
  );
}
