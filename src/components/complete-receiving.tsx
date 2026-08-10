"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";

import type { ActionState } from "@/app/(app)/transit/actions";
import { completeReceivingAction } from "@/app/(app)/transit/actions";

/**
 * The terminal step: counted stock becomes tent stock.
 *
 * Shows the exact before → after for every item BEFORE confirming, because
 * this is irreversible (docs/11-flow-transit.md — `RECEIVED` is terminal) and
 * quantities that change without warning are how stock counts stop being
 * trusted.
 */
export function CompleteReceiving({
  shipmentId,
  allCounted,
  remaining,
  unitsArriving,
  lines,
}: {
  shipmentId: string;
  allCounted: boolean;
  remaining: number;
  unitsArriving: number;
  lines: Array<{ code: string; currentTotalQty: number; receivedQty: number }>;
}) {
  const [state, action] = useActionState<ActionState, FormData>(
    completeReceivingAction,
    { ok: true },
  );
  const [confirming, setConfirming] = useState(false);

  if (!allCounted) {
    return (
      <div className="rounded-[--radius-card] border border-line bg-surface-sunken p-4 text-sm text-ink-soft">
        {remaining} item{remaining === 1 ? "" : "s"} still to count before this
        shipment can be received.
      </div>
    );
  }

  return (
    <div className="rounded-[--radius-card] border border-brand/30 bg-brand-soft p-5">
      <h2 className="font-semibold text-ink">Receive into the tent</h2>
      <p className="mt-1 text-sm text-ink-soft">
        Adds {unitsArriving} units to stock and makes them available to lend.
        This cannot be undone.
      </p>

      {!confirming ? (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className="mt-4 flex min-h-12 w-full items-center justify-center rounded-[--radius-control] bg-brand px-5 text-base font-medium text-white"
        >
          Review and receive
        </button>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="rounded-[--radius-control] border border-line bg-surface p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
              Stock after receiving
            </p>
            <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto text-sm">
              {lines.map((line) => (
                <li key={line.code} className="flex justify-between gap-3">
                  <span className="tabular font-mono text-ink">{line.code}</span>
                  <span className="tabular text-ink-soft">
                    {line.currentTotalQty} →{" "}
                    <strong className="text-ink">
                      {line.currentTotalQty + line.receivedQty}
                    </strong>
                  </span>
                </li>
              ))}
            </ul>
          </div>

          {state.message && !state.ok && (
            <p role="alert" className="text-sm font-medium text-danger">
              {state.message}
            </p>
          )}

          <form action={action} className="flex gap-3">
            <input type="hidden" name="shipmentId" value={shipmentId} />
            <ConfirmButton />
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="min-h-12 rounded-[--radius-control] border border-line bg-surface px-5 text-base font-medium text-ink-soft"
            >
              Cancel
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

function ConfirmButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="flex min-h-12 flex-1 items-center justify-center rounded-[--radius-control] bg-brand px-5 text-base font-medium text-white disabled:opacity-60"
    >
      {pending ? "Receiving…" : "Confirm — add to stock"}
    </button>
  );
}
