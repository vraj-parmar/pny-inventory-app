"use client";

import { useEffect, useState, useTransition } from "react";

import {
  cancelReturnAction,
  completeReturnAction,
} from "@/app/(app)/person/[sid]/return/actions";
import { PlaceLabel } from "@/components/place-label";
import { Chip } from "@/components/status-chip";
import type { ShelvingList } from "@/lib/services/returns";

/**
 * Putting things away.
 *
 * MIRRORS THE FETCH LIST EXACTLY, and deliberately: a box is one stop with its
 * contents behind a disclosure, loose items get a row each. Shelving is the
 * same shape of job as fetching, so a volunteer should not have to learn the
 * layout twice.
 *
 * The one difference is condition, and it sits on the HEADER rather than inside
 * the disclosure. A broken thing must not go back into general stock because
 * nobody expanded the row.
 */

const tickKey = (id: string) => `pny.shelving.${id}`;

export function ShelvingListView({ list }: { list: ShelvingList }) {
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, startTransition] = useTransition();

  /**
   * The loan is settled the moment the return is submitted, before anything is
   * shelved. Walking away leaves items on a table that the system already
   * believes are back.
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
      const stored = window.localStorage.getItem(tickKey(list.returnId));
      if (stored) setTicked(new Set(JSON.parse(stored) as string[]));
    } catch {
      /* starting unticked is fine */
    }
  }, [list.returnId]);

  const keyOf = (group: { boxId: string | null }) => group.boxId ?? "loose";

  const toggle = (key: string) => {
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      try {
        window.localStorage.setItem(tickKey(list.returnId), JSON.stringify([...next]));
      } catch {
        /* non-fatal */
      }
      return next;
    });
  };

  const clearTicks = () => {
    try {
      window.localStorage.removeItem(tickKey(list.returnId));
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
      window.localStorage.setItem(tickKey(list.returnId), JSON.stringify([...keys]));
    } catch {
      /* non-fatal */
    }
  };

  const finish = () =>
    startTransition(async () => {
      const kept = ticked;
      clearTicks();
      const result = await completeReturnAction(list.returnId);
      if (result && !result.ok) {
        restoreTicks(kept);
        setError(result.message);
      }
    });

  const cancel = () =>
    startTransition(async () => {
      const kept = ticked;
      clearTicks();
      const result = await cancelReturnAction(list.returnId, reason, list.personSid);
      if (result && !result.ok) {
        restoreTicks(kept);
        setError(result.message);
      }
    });

  const stops = list.groups;
  const allTicked = stops.every((group) => ticked.has(keyOf(group)));
  const resumed = Date.now() - new Date(list.createdAt).getTime() > 5 * 60_000;

  return (
    <div>
      <header className="rounded-card border border-line bg-surface p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-ok">Put these back</p>
        <h2 className="mt-0.5 text-xl font-semibold text-ink">{list.personName}</h2>
        <p className="tabular mt-0.5 text-sm text-ink-soft">
          SID {list.personSid}
          {list.returnedByName && ` · returned by ${list.returnedByName}`} ·{" "}
          <span className={allTicked ? "font-semibold text-ok" : ""}>
            {ticked.size} of {stops.length} shelved
          </span>
        </p>

        {resumed && (
          <p className="mt-2 rounded-control bg-warn-soft px-3 py-2 text-sm font-medium text-warn">
            Still open from earlier — this return was never finished. The loan is
            already settled, so finish shelving or cancel it to put the debt back.
          </p>
        )}
      </header>

      <ol className="mt-4 space-y-3">
        {stops.map((group, index) => {
          const key = keyOf(group);
          const done = ticked.has(key);
          const isBox = group.boxId !== null;
          const units = group.lines.reduce((sum, line) => sum + line.qty, 0);
          const problems = group.lines.filter((line) => line.condition !== "GOOD");

          return (
            <li
              key={key}
              className={`rounded-card border ${
                done
                  ? "border-ok bg-ok-soft"
                  : problems.length > 0
                    ? "border-warn bg-warn-soft"
                    : "border-line bg-surface"
              }`}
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
                    {isBox ? `Box ${group.boxLabel}` : "Costumes and loose items"}
                  </span>
                  <span className="mt-0.5 block text-sm text-ink-soft">
                    {group.lines.length} item{group.lines.length === 1 ? "" : "s"} · {units} unit
                    {units === 1 ? "" : "s"}
                  </span>

                  {/* Never behind a disclosure: a broken thing must not be
                      shelved because nobody expanded the row. */}
                  {problems.length > 0 && (
                    <span className="mt-1 flex flex-wrap gap-2">
                      {problems.some((l) => l.condition === "DAMAGED") && (
                        <Chip tone="warn">Damage inside — keep separate</Chip>
                      )}
                      {problems.some((l) => l.condition === "LOST") && (
                        <Chip tone="danger">Something recorded lost</Chip>
                      )}
                    </span>
                  )}
                </span>
              </button>

              <div className="border-t border-line/70 px-4 pb-4 pt-2">
                {isBox ? (
                  <details>
                    <summary className="cursor-pointer py-1 text-sm font-medium text-ink-faint">
                      What is going back in it
                    </summary>
                    <Contents lines={group.lines} />
                  </details>
                ) : (
                  <Contents lines={group.lines} />
                )}
              </div>
            </li>
          );
        })}
      </ol>

      <footer className="sticky bottom-4 mt-6 space-y-3 rounded-card border border-line bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-lg">
        {error && (
          <p role="alert" className="text-sm font-medium text-danger">
            {error}
          </p>
        )}

        {cancelling ? (
          <div className="space-y-3">
            <label className="block">
              <span className="text-sm font-medium text-ink">Why cancel this return?</span>
              <input
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder="e.g. wrong person"
                className="mt-1 min-h-12 w-full rounded-control border border-line bg-surface px-3.5 text-base text-ink"
              />
            </label>
            <p className="text-sm text-ink-soft">
              The loan reopens and they owe these items again. Anything recorded
              damaged or lost stops being written off.
            </p>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={cancel}
                disabled={pending}
                className="min-h-12 flex-1 rounded-control bg-danger px-4 text-base font-semibold text-white disabled:opacity-60"
              >
                {pending ? "Cancelling…" : "Cancel this return"}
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
        ) : (
          <>
            <button
              type="button"
              onClick={finish}
              disabled={!allTicked || pending || error !== null}
              className="min-h-14 w-full rounded-control bg-ok px-5 text-base font-semibold text-white disabled:opacity-50"
            >
              {pending
                ? "Finishing…"
                : allTicked
                  ? "All shelved — done"
                  : `${stops.length - ticked.size} still to shelve`}
            </button>
            <button
              type="button"
              onClick={() => setCancelling(true)}
              className="min-h-11 w-full text-sm font-medium text-ink-faint"
            >
              Cancel this return
            </button>
          </>
        )}
      </footer>
    </div>
  );
}

/** What is inside a stop. Condition is per line, so it is stated per line. */
function Contents({ lines }: { lines: ShelvingList["groups"][number]["lines"] }) {
  return (
    <ul className="space-y-1.5 pt-1">
      {lines.map((line, index) => (
        <li
          key={`${line.itemId}-${line.condition}-${index}`}
          className="flex items-start justify-between gap-3"
        >
          <span className="min-w-0">
            <span className="tabular font-mono text-sm font-semibold text-brand">{line.code}</span>{" "}
            <span className="text-sm text-ink">{line.name}</span>
            {line.condition === "LOST" ? (
              <span className="block text-sm text-danger">
                Nothing to shelve — recorded as lost
              </span>
            ) : (
              /**
               * LOUD, and warning when there is nowhere — the same treatment
               * the fetch list gives, because this screen has the same job in
               * reverse. Putting a costume back in the bag it came from is what
               * makes it findable next time; a garland in the wrong crate or a
               * dhoti in the wrong bag is lost until somebody empties both.
               *
               * It was rendering small and grey, and rendering NOTHING at all
               * for anything in no container — which is the one case that most
               * needs saying out loud.
               */
              <PlaceLabel
                boxes={line.boxLabel ? [line.boxLabel] : []}
                bags={line.bags}
                tone="loud"
                className="block"
              />
            )}
            {line.condition === "DAMAGED" && (
              <span className="block text-sm text-warn">
                Keep separate — not back into general stock
              </span>
            )}
          </span>
          <span className="tabular shrink-0 text-base font-semibold text-ink">×{line.qty}</span>
        </li>
      ))}
    </ul>
  );
}
