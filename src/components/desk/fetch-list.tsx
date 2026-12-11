"use client";

import { useEffect, useState, useTransition } from "react";

import {
  cancelCollectionAction,
  completeCollectionAction,
} from "@/app/(app)/person/[sid]/collect/actions";
import { PlaceLabel } from "@/components/place-label";
import type { FetchList } from "@/lib/services/collect";

/**
 * The volunteer's walking list.
 *
 * A working document, not a confirmation toast: it stays up, it is sorted into
 * a walking order by the server, and it is ticked off stop by stop.
 *
 * A BOX IS ONE STOP. It was packed ahead and is picked up whole, so ticking it
 * means "I have the box", not "I have verified eight props" — the contents fold
 * away behind a disclosure for the times something looks wrong. The header
 * count then matches the number of things actually being carried.
 *
 * The wording is FETCH and FIND, never "collect". Everywhere else in this app
 * collecting is what the member does; using the same word for the volunteer's
 * errand made a screen that read as if it were asking them to collect twice.
 *
 * Tick state is per-viewer in localStorage keyed by collection, so a locked
 * phone mid-walk does not lose progress. The LIST always comes from the server.
 *
 * NOT A MODAL. It was a fixed full-screen overlay, which fought the app shell
 * for the viewport and left the nav showing through a page-height gap. It is a
 * step in a flow, not something layered over one — so it lays out like every
 * other screen, and the action bar sticks to the bottom rather than the page
 * being pinned to it.
 */

const tickKey = (id: string) => `pny.fetch.${id}`;

export function FetchListView({ list }: { list: FetchList }) {
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, startTransition] = useTransition();

  /**
   * Warn before the tab closes. By this point stock is committed and the box is
   * claimed, so walking away does not undo anything — it leaves a collection
   * nobody is holding. Browsers only allow this on a real close or reload,
   * which is exactly the accident worth catching.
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
      const stored = window.localStorage.getItem(tickKey(list.collectionId));
      if (stored) setTicked(new Set(JSON.parse(stored) as string[]));
    } catch {
      // A corrupt or unavailable store just means starting the walk unticked.
    }
  }, [list.collectionId]);

  const keyOf = (group: { boxId: string | null }) => group.boxId ?? "loose";

  const toggle = (key: string) => {
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      try {
        window.localStorage.setItem(tickKey(list.collectionId), JSON.stringify([...next]));
      } catch {
        // Non-fatal: ticking still works for this session.
      }
      return next;
    });
  };

  const clearTicks = () => {
    try {
      window.localStorage.removeItem(tickKey(list.collectionId));
    } catch {
      /* ignore */
    }
  };

  /**
   * Finishing and cancelling navigate from the SERVER (the actions redirect),
   * so a successful call does not come back here. The ticks are cleared just
   * before, and put back if the server refuses, so a failed attempt loses
   * nothing.
   */
  const restoreTicks = (keys: Set<string>) => {
    try {
      window.localStorage.setItem(tickKey(list.collectionId), JSON.stringify([...keys]));
    } catch {
      /* non-fatal */
    }
  };

  const complete = () =>
    startTransition(async () => {
      const kept = ticked;
      clearTicks();
      const result = await completeCollectionAction(list.collectionId);
      if (result && !result.ok) {
        restoreTicks(kept);
        setError(result.message);
      }
    });

  const cancel = () =>
    startTransition(async () => {
      const kept = ticked;
      clearTicks();
      const result = await cancelCollectionAction(list.collectionId, reason, list.personSid);
      if (result && !result.ok) {
        restoreTicks(kept);
        setError(result.message);
      }
    });

  // Anything more than a few minutes old was abandoned, not just started.
  const resumed = Date.now() - new Date(list.createdAt).getTime() > 5 * 60_000;
  const stops = list.groups;
  const allTicked = stops.every((group) => ticked.has(keyOf(group)));

  return (
    <div>
      <header className="rounded-card border border-line bg-surface p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-brand">
          Fetch these from storage
        </p>
        <h2 className="mt-0.5 text-xl font-semibold text-ink">{list.personName}</h2>
        <p className="tabular mt-0.5 text-sm text-ink-soft">
          SID {list.personSid} · {list.totalUnits} unit{list.totalUnits === 1 ? "" : "s"} ·{" "}
          <span className={allTicked ? "font-semibold text-ok" : ""}>
            {ticked.size} of {stops.length} found
          </span>
        </p>

        {/* Picked up again rather than started now. Saying so stops a volunteer
            wondering why a list appeared for somebody they just looked up. */}
        {resumed && (
          <p className="mt-2 rounded-control bg-warn-soft px-3 py-2 text-sm font-medium text-warn">
            Still open from earlier — this collection was never finished. Carry on,
            or cancel it below to put everything back.
          </p>
        )}
      </header>

      <ol className="mt-4 space-y-3">
        {stops.map((group, index) => {
          const key = keyOf(group);
          const done = ticked.has(key);
          const isBox = group.boxId !== null;
          const units = group.lines.reduce((sum, line) => sum + line.qty, 0);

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

              <div className="border-t border-line/70 px-4 pb-4 pt-2">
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

      {/* Sticky, not fixed: it stays in reach while the list scrolls without
          taking the viewport away from the list. */}
      <footer className="sticky bottom-4 mt-6 space-y-3 rounded-card border border-line bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-lg">
        {error && (
          <p role="alert" className="text-sm font-medium text-danger">
            {error}
          </p>
        )}

        {cancelling ? (
          <div className="space-y-3">
            <label className="block">
              <span className="text-sm font-medium text-ink">Why is this being cancelled?</span>
              <input
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="e.g. item not on the shelf"
                className="mt-1 min-h-12 w-full rounded-control border border-line bg-surface px-3.5 text-base text-ink"
              />
            </label>
            <p className="text-sm text-ink-soft">
              Nothing was handed over, so the stock goes back and the box becomes
              collectable again.
            </p>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={cancel}
                disabled={pending}
                className="min-h-12 flex-1 rounded-control bg-danger px-4 text-base font-semibold text-white disabled:opacity-60"
              >
                {pending ? "Cancelling…" : "Cancel this collection"}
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
              Confirm everything was handed to {list.personName}?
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
              {allTicked ? "All found — hand over" : `${stops.length - ticked.size} still to find`}
            </button>
            <button
              type="button"
              onClick={() => setCancelling(true)}
              className="min-h-11 w-full text-sm font-medium text-ink-faint"
            >
              Something is missing — cancel this collection
            </button>
          </>
        )}
      </footer>
    </div>
  );
}

/**
 * What is inside a stop. For a box this is reference material behind a
 * disclosure — the volunteer carries the box and only opens this when a count
 * looks wrong. For the loose group it is the list itself, so each line keeps
 * its bag label.
 */
function Contents({
  lines,
  showWhere,
}: {
  lines: FetchList["groups"][number]["lines"];
  showWhere: boolean;
}) {
  return (
    <ul className="space-y-1.5 pt-1">
      {lines.map((line) => (
        <li key={line.itemId} className="flex items-start justify-between gap-3">
          <span className="min-w-0">
            <span className="tabular font-mono text-sm font-semibold text-brand">{line.code}</span>{" "}
            <span className="text-sm text-ink">{line.name}</span>
            {showWhere && (
              <PlaceLabel boxes={line.boxes} bags={line.bags} tone="loud" className="block" />
            )}
          </span>
          <span className="tabular shrink-0 text-base font-semibold text-ink">×{line.qty}</span>
        </li>
      ))}
    </ul>
  );
}
