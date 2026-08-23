"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

import { failLineAction, verifyLineAction } from "@/app/(app)/eod/actions";
import { Chip } from "@/components/status-chip";
import type { EodFailReason } from "@/generated/prisma/client";
import { FAIL_REASONS } from "@/lib/eod-reasons";
import type { EodQueueLine } from "@/lib/services/eod";

/**
 * One line in the EoD queue (FR-50 to FR-54).
 *
 * Shows what to count and the item's total for context. Verifying is one tap;
 * failing asks for a reason, because "it did not match" without a reason is
 * unactionable the next morning.
 *
 * A stale screen gets a refusal naming who already decided the line — never a
 * silent no-op, and never a second decision.
 */
export function EodLine({ line }: { line: EodQueueLine }) {
  const router = useRouter();
  const [failing, setFailing] = useState(false);
  const [reason, setReason] = useState<EodFailReason>("NOT_ON_SHELF");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<"verified" | "failed" | null>(null);
  const [pending, startTransition] = useTransition();
  const failPanel = useRef<HTMLDivElement>(null);

  /**
   * Opening the panel grows the card by roughly 200px, which on a phone can
   * push the confirm button under the fixed bottom nav — it looks like there
   * is no way to submit. Scroll it into view so the action is always reachable.
   */
  useEffect(() => {
    if (failing) {
      failPanel.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [failing]);

  const verify = () =>
    startTransition(async () => {
      setError(null);
      const result = await verifyLineAction(line.lineId);
      if (result.ok) {
        setDone("verified");
        router.refresh();
      } else setError(result.message ?? "Could not verify");
    });

  const fail = () =>
    startTransition(async () => {
      setError(null);
      const result = await failLineAction(line.lineId, reason, note);
      if (result.ok) {
        setDone("failed");
        router.refresh();
      } else setError(result.message ?? "Could not record that");
    });

  if (done) {
    return (
      <li
        className={`rounded-card border p-4 ${
          done === "verified" ? "border-ok/40 bg-ok-soft" : "border-warn/40 bg-warn-soft"
        }`}
      >
        <p className="text-sm font-medium">
          <span className="tabular font-mono font-semibold">{line.code}</span>{" "}
          {done === "verified" ? (
            <span className="text-ok">verified — back in stock</span>
          ) : (
            <span className="text-warn">failed — the loan has reopened</span>
          )}
        </p>
      </li>
    );
  }

  // Damaged and lost are pre-verified: shown for awareness, nothing to count.
  if (!line.actionable) {
    return (
      <li className="rounded-card border border-line bg-surface-sunken p-4 opacity-80">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="tabular font-mono text-sm font-semibold text-brand">
                {line.code}
              </span>
              <Chip tone={line.condition === "LOST" ? "danger" : "warn"}>
                {line.condition === "LOST" ? "Lost" : "Damaged"}
              </Chip>
            </div>
            <p className="truncate font-medium text-ink">{line.name}</p>
            <p className="mt-0.5 text-sm text-ink-soft">
              SID {line.personSid} · already settled, no count needed
            </p>
          </div>
          <span className="tabular shrink-0 text-xl font-semibold text-ink-faint">
            ×{line.qty}
          </span>
        </div>
      </li>
    );
  }

  return (
    <li
      className={`rounded-card border bg-surface p-4 ${
        line.stale ? "border-warn" : "border-line"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="tabular font-mono text-sm font-semibold text-brand">
              {line.code}
            </span>
            {line.stale && <Chip tone="warn">Waiting over a day</Chip>}
          </div>
          <p className="truncate font-medium text-ink">{line.name}</p>
          {/* Where it goes back. The check is done on foot and there are no
              shelf locations any more, so this is the whole instruction. */}
          {line.boxLabel || line.bagLabels.length > 0 ? (
            <p className="mt-0.5 text-sm font-medium text-ink">
              {[
                line.boxLabel ? `Box ${line.boxLabel}` : null,
                line.bagLabels.length > 0
                  ? line.bagLabels.map((b) => `Bag ${b}`).join(" or ")
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          ) : (
            <p className="mt-0.5 text-sm text-ink-faint">Not in a box or bag</p>
          )}
          <p className="mt-0.5 text-sm text-ink-soft">
            Returned by {line.returnedByName ?? line.personName} · SID {line.personSid}
          </p>
        </div>

        <div className="shrink-0 text-right">
          <p className="tabular text-3xl font-semibold leading-none text-ink">
            {line.qty}
          </p>
          <p className="text-xs text-ink-faint">to count</p>
          <p className="tabular mt-1 text-xs text-ink-faint">
            {line.itemTotalQty} in total
          </p>
        </div>
      </div>

      {error && (
        <p role="alert" className="mt-3 text-sm font-medium text-danger">
          {error}
        </p>
      )}

      {failing ? (
        <div ref={failPanel} className="mt-3 space-y-3 border-t border-line pt-3">
          <label className="block">
            <span className="block text-sm font-medium text-ink">What went wrong?</span>
            <select
              value={reason}
              onChange={(event) => {
                setReason(event.target.value as EodFailReason);
                setError(null);
              }}
              className="mt-1 min-h-12 w-full rounded-control border border-line bg-surface px-3 text-base text-ink"
            >
              {FAIL_REASONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <input
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
              setError(null);
            }}
            placeholder="Anything useful to add"
            className="min-h-12 w-full rounded-control border border-line bg-surface px-3.5 text-base text-ink"
          />
          <p className="text-sm text-ink-soft">
            The whole line is unwound and SID {line.personSid} owes these{" "}
            {line.qty} again. Enter the real quantity as a fresh check-in.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={fail}
              disabled={pending || error !== null}
              // Deliberately bg-warn-soft + text-warn rather than a solid fill with
              // white text. Dark-on-light cannot become invisible if a utility
              // fails to generate, and this button is the one destructive action
              // on the screen — it must never be the thing that disappears.
              className="min-h-12 flex-1 rounded-control border-2 border-warn bg-warn-soft px-4 text-base font-semibold text-warn disabled:opacity-60"
            >
              {pending ? "Recording…" : `Fail — reopen ${line.qty} on SID ${line.personSid}`}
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
        <div className="mt-3 flex gap-2 border-t border-line pt-3">
          <button
            type="button"
            onClick={verify}
            disabled={pending || error !== null}
            className="min-h-12 flex-1 rounded-control bg-ok px-4 text-base font-semibold text-white disabled:opacity-60"
          >
            {pending ? "…" : `All ${line.qty} there`}
          </button>
          <button
            type="button"
            onClick={() => setFailing(true)}
            className="min-h-12 rounded-control border border-warn px-4 text-base font-medium text-warn"
          >
            Not right
          </button>
        </div>
      )}
    </li>
  );
}
