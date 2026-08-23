"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { failLineAction, verifyLineAction } from "@/app/(app)/eod/actions";
import { PlaceLabel } from "@/components/place-label";
import { Chip } from "@/components/status-chip";
import type { EodFailReason } from "@/generated/prisma/client";
import { FAIL_REASONS } from "@/lib/eod-reasons";
import type { EodQueueLine } from "@/lib/services/eod";

/**
 * One line in the end-of-day queue.
 *
 * VERIFY IS ALL-OR-NOTHING. There is no partial tick, because a nearly-right
 * count is a wrong count: it gets failed and re-entered as a fresh return.
 * Offering "verify 3 of 4" would mean splitting the allocations proportionally,
 * which is the arithmetic the whole data model exists to avoid.
 *
 * Failing needs a reason, so the queue is a record of what went wrong rather
 * than a list of things somebody clicked. It is also the destructive-looking
 * option, so it sits behind a step rather than beside the verify button where a
 * thumb could catch it.
 */
export function EodLine({ line }: { line: EodQueueLine }) {
  const router = useRouter();
  const [failing, setFailing] = useState(false);
  const [reason, setReason] = useState<EodFailReason>("NOT_ON_SHELF");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const verify = () =>
    startTransition(async () => {
      setError(null);
      const result = await verifyLineAction(line.lineId);
      if (!result.ok) {
        // Almost always "already verified by somebody else": two checkers with
        // the same stale list. Refreshing is what makes the row go away.
        setError(result.message);
        router.refresh();
        return;
      }
      router.refresh();
    });

  const fail = () =>
    startTransition(async () => {
      setError(null);
      const result = await failLineAction({
        lineId: line.lineId,
        reason,
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      if (!result.ok) {
        setError(result.message);
        router.refresh();
        return;
      }
      setFailing(false);
      router.refresh();
    });

  const problem = line.condition !== "GOOD";

  return (
    <li
      className={`rounded-card border p-4 ${
        !line.actionable
          ? "border-line bg-surface-sunken"
          : line.stale
            ? "border-warn bg-warn-soft"
            : "border-line bg-surface"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="tabular font-mono text-sm font-semibold text-brand">{line.code}</span>
            {line.stale && <Chip tone="warn">Waiting over a day</Chip>}
            {problem && (
              <Chip tone={line.condition === "LOST" ? "danger" : "warn"}>
                {line.condition === "LOST" ? "Lost" : "Damaged"}
              </Chip>
            )}
          </div>

          <p className="mt-0.5 font-medium text-ink">{line.name}</p>

          {/* Where it goes back. The check is done on foot, so this is the
              instruction, not metadata. */}
          <PlaceLabel
            boxes={line.boxLabel ? [line.boxLabel] : []}
            bags={line.bagLabels}
            tone="loud"
            className="mt-0.5 block"
          />

          <p className="mt-1 text-sm text-ink-soft">
            Returned by {line.returnedByName ?? line.personName} · SID {line.personSid}
          </p>
        </div>

        <div className="shrink-0 text-right">
          <p className="tabular text-3xl font-semibold leading-none text-ink">{line.qty}</p>
          <p className="text-xs text-ink-faint">to count</p>
          <p className="tabular mt-1 text-xs text-ink-faint">of {line.itemTotalQty} total</p>
        </div>
      </div>

      {error && (
        <p role="alert" className="mt-3 text-sm font-medium text-danger">
          {error}
        </p>
      )}

      {!line.actionable ? (
        <p className="mt-3 border-t border-line pt-3 text-sm text-ink-soft">
          Written off at the desk — nothing to count. Shown so you know about it.
        </p>
      ) : failing ? (
        <div className="mt-3 space-y-3 border-t border-line pt-3">
          <fieldset>
            <legend className="text-sm font-medium text-ink">What went wrong?</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {FAIL_REASONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setReason(option.value)}
                  aria-pressed={reason === option.value}
                  className={`min-h-11 rounded-control border px-3 text-sm font-medium ${
                    reason === option.value
                      ? "border-brand bg-brand text-white"
                      : "border-line text-ink-soft"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </fieldset>

          <input
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Anything worth recording?"
            className="min-h-12 w-full rounded-control border border-line bg-surface px-3.5 text-base text-ink"
          />

          <p className="text-sm text-ink-soft">
            The loan reopens and they owe these {line.qty} again. Nothing becomes
            available — a pending return never was.
          </p>

          <div className="flex gap-3">
            <button
              type="button"
              onClick={fail}
              disabled={pending}
              className="min-h-12 flex-1 rounded-control bg-danger px-4 text-base font-semibold text-white disabled:opacity-60"
            >
              {pending ? "Recording…" : "Record the failure"}
            </button>
            <button
              type="button"
              onClick={() => setFailing(false)}
              className="min-h-12 rounded-control border border-line px-4 text-base font-medium text-ink-soft"
            >
              Back
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex gap-3 border-t border-line pt-3">
          <button
            type="button"
            onClick={verify}
            disabled={pending}
            className="min-h-12 flex-1 rounded-control bg-ok px-4 text-base font-semibold text-white disabled:opacity-60"
          >
            {pending ? "Verifying…" : `All ${line.qty} on the shelf`}
          </button>
          <button
            type="button"
            onClick={() => setFailing(true)}
            className="min-h-12 rounded-control border border-line px-4 text-base font-medium text-warn"
          >
            Not right
          </button>
        </div>
      )}
    </li>
  );
}
