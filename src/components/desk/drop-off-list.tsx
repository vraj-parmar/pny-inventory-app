"use client";

import { useEffect, useState, useTransition } from "react";

import {
  cancelCheckinAction,
  completeCheckinAction,
} from "@/app/(app)/desk/check-in/actions";
import { Chip } from "@/components/status-chip";
import type { DropOffList as DropOffData } from "@/lib/services/checkin";

/**
 * The drop-off list (FR-35, FR-36).
 *
 * Mirrors the check-out pick-list EXACTLY, and deliberately: a box is one stop
 * with its contents behind a disclosure, loose items get a row each. Putting
 * away is the same shape of job as fetching, so a volunteer should not have to
 * learn the layout twice.
 *
 * Damaged and lost lines are called out so nothing broken goes back into
 * general stock, and a box carrying either says so on its header — that is the
 * one thing this screen must not bury behind a disclosure.
 */
const tickKey = (id: string) => `pny.dropoff.${id}`;

export function DropOffList({
  dropOff,
  onDone,
}: {
  dropOff: DropOffData;
  onDone: () => void;
}) {
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(tickKey(dropOff.transactionId));
      if (stored) setTicked(new Set(JSON.parse(stored) as string[]));
    } catch {
      /* starting unticked is fine */
    }
  }, [dropOff.transactionId]);

  const keyOf = (group: { boxId: string | null }) => group.boxId ?? "loose";

  const toggle = (key: string) => {
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      try {
        window.localStorage.setItem(
          tickKey(dropOff.transactionId),
          JSON.stringify([...next]),
        );
      } catch {
        /* non-fatal */
      }
      return next;
    });
  };

  const clear = () => {
    try {
      window.localStorage.removeItem(tickKey(dropOff.transactionId));
    } catch {
      /* ignore */
    }
  };

  const finish = () =>
    startTransition(async () => {
      const result = await completeCheckinAction(dropOff.transactionId);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      clear();
      onDone();
    });

  const cancel = () =>
    startTransition(async () => {
      const result = await cancelCheckinAction(dropOff.transactionId, reason);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      clear();
      onDone();
    });

  const stops = dropOff.groups;
  const allTicked = stops.every((group) => ticked.has(keyOf(group)));

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-canvas">
      <header className="border-b border-line bg-surface px-4 py-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-ok">
          Put these back
        </p>
        <h2 className="mt-0.5 text-xl font-semibold text-ink">{dropOff.personName}</h2>
        <p className="tabular mt-0.5 text-sm text-ink-soft">
          SID {dropOff.personSid}
          {dropOff.returnedByName && ` · returned by ${dropOff.returnedByName}`} ·{" "}
          <span className={allTicked ? "font-semibold text-ok" : ""}>
            {ticked.size} of {stops.length} shelved
          </span>
        </p>
      </header>

      <ol className="flex-1 space-y-2 overflow-y-auto p-4">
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

              <div className="border-t border-line/70 px-4 pb-3 pt-2">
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

      <footer className="space-y-3 border-t border-line bg-surface p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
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
              The loan reopens and they owe these items again.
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
function Contents({ lines }: { lines: DropOffData["lines"] }) {
  return (
    <ul className="space-y-1.5 pt-1">
      {lines.map((line, index) => (
        <li key={`${line.itemId}-${line.condition}-${index}`} className="flex items-start justify-between gap-3">
          <span className="min-w-0">
            <span className="tabular font-mono text-sm font-semibold text-brand">{line.code}</span>{" "}
            <span className="text-sm text-ink">{line.name}</span>
            {line.condition === "LOST" && (
              <span className="block text-sm text-danger">Nothing to shelve — recorded as lost</span>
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
