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

  /**
   * Warn before the tab closes.
   *
   * By this point the stock is committed and the box is claimed, so walking
   * away does not undo anything — it leaves a collection nobody is holding.
   * The browser only allows this on a real close or reload, which is exactly
   * the accident worth catching; an in-app navigation still needs the SID
   * lookup to find it again, and it does.
   */
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);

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

  /**
   * A BOX IS ONE STOP. It was packed ahead and is picked up whole, so ticking
   * it means "I have the box", not "I have verified eight props". The contents
   * fold away behind a disclosure for the times something looks wrong.
   *
   * Ticking is therefore per GROUP, not per line — which also means the count
   * in the header matches the number of things the volunteer physically carries.
   */
  // Anything more than a few minutes old was abandoned, not just started.
  const resumed = Date.now() - new Date(pickList.createdAt).getTime() > 5 * 60_000;
  const groupKey = (group: { boxId: string | null }) => group.boxId ?? "loose";
  const stops = pickList.groups;
  const allTicked = stops.every((group) => ticked.has(groupKey(group)));
  const totalUnits = pickList.lines.reduce((sum, line) => sum + line.qty, 0);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-canvas">
      <header className="border-b border-line bg-surface px-4 py-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-brand">
          Fetch these from storage
        </p>
        {/* Picked up again rather than started now. Saying so stops a volunteer
            wondering why a list appeared for somebody they just looked up. */}
        {resumed && (
          <p className="mt-1 rounded-control bg-warn-soft px-3 py-2 text-sm font-medium text-warn">
            Still open from earlier — this collection was never finished. Carry
            on, or cancel it at the bottom to put everything back.
          </p>
        )}
        <h2 className="mt-0.5 text-xl font-semibold text-ink">
          {pickList.personName}
        </h2>
        <p className="tabular mt-0.5 text-sm text-ink-soft">
          SID {pickList.personSid} · {totalUnits} unit{totalUnits === 1 ? "" : "s"} ·{" "}
          <span className={allTicked ? "font-semibold text-ok" : ""}>
            {ticked.size} of {stops.length} found
          </span>
        </p>
      </header>

      <ol className="flex-1 space-y-2 overflow-y-auto p-4">
        {stops.map((group, index) => {
          const key = groupKey(group);
          const done = ticked.has(key);
          const units = group.lines.reduce((sum, line) => sum + line.qty, 0);
          const isBox = group.boxId !== null;

          return (
            <li
              key={key}
              className={`rounded-card border ${done ? "border-ok bg-ok-soft" : "border-line bg-surface"}`}
            >
              <button
                type="button"
                onClick={() => toggle(key)}
                className="flex w-full items-center gap-3 p-4 text-left"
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
                  <span
                    className={`block text-lg font-semibold ${done ? "text-ink-soft line-through" : "text-ink"}`}
                  >
                    {isBox ? `Box ${group.boxLabel}` : "Costumes and extras"}
                  </span>
                  <span className="mt-0.5 block text-sm text-ink-soft">
                    {group.lines.length} item{group.lines.length === 1 ? "" : "s"} · {units} unit
                    {units === 1 ? "" : "s"}
                  </span>
                </span>

                <span className="sr-only">{done ? "Found" : "Not found yet"}</span>
              </button>

              <div className="border-t border-line/70 px-4 pb-3 pt-2">
                {isBox ? (
                  <details>
                    <summary className="cursor-pointer py-1 text-sm font-medium text-ink-faint">
                      What is in it
                    </summary>
                    <Contents lines={group.lines} showWhere={false} />
                  </details>
                ) : (
                  <Contents lines={group.lines} showWhere />
                )}
              </div>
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
              Confirm everything was handed to {pickList.personName}?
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
                : `${stops.length - ticked.size} still to find`}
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
 * What is inside a stop.
 *
 * For a box this is reference material behind a disclosure — the volunteer
 * carries the box, and only opens this when a count looks wrong. For the loose
 * group it is the list itself, so each line keeps its bag label.
 */
function Contents({ lines, showWhere }: { lines: PickListData["lines"]; showWhere: boolean }) {
  return (
    <ul className="space-y-1.5 pt-1">
      {lines.map((line) => (
        <li key={line.itemId} className="flex items-start justify-between gap-3">
          <span className="min-w-0">
            <span className="tabular font-mono text-sm font-semibold text-brand">{line.code}</span>{" "}
            <span className="text-sm text-ink">{line.name}</span>
            {showWhere && <WhereToFindIt boxes={line.boxes} bags={line.bags} />}
          </span>
          <span className="tabular shrink-0 text-base font-semibold text-ink">×{line.qty}</span>
        </li>
      ))}
    </ul>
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
