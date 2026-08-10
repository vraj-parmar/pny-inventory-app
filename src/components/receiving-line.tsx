"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";

import type { ActionState } from "@/app/(app)/transit/actions";
import { recordLineAction } from "@/app/(app)/transit/actions";
import { LocationLabel } from "@/components/location-label";
import type { ShipmentLineView } from "@/lib/services/shipments";

/**
 * One manifest line during receiving (FR-84/FR-85).
 *
 * Designed for someone standing at a pallet with a phone in one hand: the count
 * field is first and autofocuses the numeric keypad, and the discrepancy note
 * only appears once the count actually differs — so the common case is two taps.
 */
export function ReceivingLine({
  line,
  shipmentId,
  readOnly,
}: {
  line: ShipmentLineView;
  shipmentId: string;
  readOnly: boolean;
}) {
  const [state, action] = useActionState<ActionState, FormData>(recordLineAction, {
    ok: true,
  });
  const [count, setCount] = useState(
    line.receivedQty === null ? "" : String(line.receivedQty),
  );

  const parsed = count.trim() === "" ? null : Number.parseInt(count, 10);
  const differs = parsed !== null && !Number.isNaN(parsed) && parsed !== line.expectedQty;
  const counted = line.receivedQty !== null;

  return (
    <li
      className={`rounded-[--radius-card] border bg-surface p-4 ${
        counted ? "border-ok/40" : "border-line"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="tabular font-mono text-sm font-semibold text-brand">{line.code}</p>
          <p className="truncate font-medium text-ink">{line.name}</p>
          <LocationLabel parts={line} className="mt-0.5 block" />
        </div>
        <div className="shrink-0 text-right">
          <p className="text-xs text-ink-faint">Manifest</p>
          <p className="tabular text-2xl font-semibold leading-none text-ink">
            {line.expectedQty}
          </p>
        </div>
      </div>

      {readOnly ? (
        <p className="mt-3 border-t border-line pt-3 text-sm">
          <span className="tabular font-semibold text-ink">{line.receivedQty}</span>{" "}
          <span className="text-ink-soft">received</span>
          {line.discrepancyNote && (
            <span className="mt-1 block text-warn">{line.discrepancyNote}</span>
          )}
        </p>
      ) : (
        <form action={action} className="mt-3 space-y-3 border-t border-line pt-3">
          <input type="hidden" name="lineId" value={line.id} />
          <input type="hidden" name="shipmentId" value={shipmentId} />

          <div className="grid grid-cols-4 gap-2">
            <label className="block">
              <span className="block text-xs font-medium text-ink">Counted</span>
              <input
                name="receivedQty"
                type="number"
                inputMode="numeric"
                min={0}
                required
                value={count}
                onChange={(event) => setCount(event.target.value)}
                className={`mt-1 min-h-12 w-full rounded-[--radius-control] border px-2.5 text-base text-ink ${
                  differs ? "border-warn bg-warn-soft" : "border-line bg-surface"
                }`}
              />
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-ink">Rack</span>
              <input
                name="rack"
                type="number"
                inputMode="numeric"
                min={0}
                defaultValue={line.rack ?? ""}
                className="mt-1 min-h-12 w-full rounded-[--radius-control] border border-line bg-surface px-2.5 text-base text-ink"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-ink">Row</span>
              <input
                name="rowLetter"
                maxLength={1}
                defaultValue={line.rowLetter ?? ""}
                className="mt-1 min-h-12 w-full rounded-[--radius-control] border border-line bg-surface px-2.5 text-base uppercase text-ink"
              />
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-ink">Box</span>
              <input
                name="box"
                type="number"
                inputMode="numeric"
                min={0}
                defaultValue={line.box ?? ""}
                className="mt-1 min-h-12 w-full rounded-[--radius-control] border border-line bg-surface px-2.5 text-base text-ink"
              />
            </label>
          </div>

          {/* Only asked for when it is actually needed — FR-85. */}
          {differs && (
            <label className="block">
              <span className="block text-xs font-medium text-warn">
                Counted {parsed} but the manifest says {line.expectedQty} — why?
              </span>
              <input
                name="discrepancyNote"
                required
                defaultValue={line.discrepancyNote ?? ""}
                placeholder="e.g. one box short, damaged in transit"
                className="mt-1 min-h-12 w-full rounded-[--radius-control] border border-warn bg-surface px-3 text-base text-ink"
              />
            </label>
          )}

          {state.message && !state.ok && (
            <p role="alert" className="text-sm font-medium text-danger">
              {state.message}
            </p>
          )}

          <div className="flex items-center gap-3">
            <SaveButton counted={counted} blocked={!state.ok && Boolean(state.message)} />
            {counted && !state.message && (
              <span className="text-sm font-medium text-ok">Counted ✓</span>
            )}
            {state.ok && state.message && (
              <span className="text-sm font-medium text-ok">{state.message}</span>
            )}
          </div>
        </form>
      )}
    </li>
  );
}

function SaveButton({ counted, blocked }: { counted: boolean; blocked: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending || blocked}
      className="min-h-11 rounded-[--radius-control] border border-line bg-surface px-4 text-sm font-medium text-ink disabled:opacity-50"
    >
      {pending ? "Saving…" : counted ? "Update count" : "Save count"}
    </button>
  );
}
