"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";

import type { ActionState } from "@/app/(app)/transit/actions";
import { createShipmentAction } from "@/app/(app)/transit/actions";

const LEGS = [
  { value: "ARRIVE_PARIS", label: "Arriving in Paris (direct, e.g. from India)" },
  { value: "LONDON_TO_PARIS", label: "London → Paris" },
  { value: "ARRIVE_LONDON", label: "Arriving at London" },
  { value: "OUTBOUND_FROM_PARIS", label: "Leaving Paris (after the event)" },
] as const;

const MODES = [
  { value: "CONTAINER", label: "Container" },
  { value: "VEHICLE", label: "Van or lorry" },
  { value: "AIR", label: "Air freight" },
  { value: "HAND_CARRY", label: "Hand carried" },
] as const;

export function NewShipment() {
  const [state, action] = useActionState<ActionState, FormData>(createShipmentAction, {
    ok: true,
  });
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-12 w-full items-center justify-center rounded-[--radius-control] bg-brand px-4 text-base font-medium text-white"
      >
        New shipment
      </button>
    );
  }

  return (
    <form
      action={action}
      className="space-y-3 rounded-[--radius-card] border border-line bg-surface p-5"
    >
      <label className="block">
        <span className="block text-sm font-medium text-ink">Reference</span>
        <input
          name="reference"
          required
          placeholder="e.g. Container 2, or Mayur's van"
          className="mt-1 min-h-12 w-full rounded-[--radius-control] border border-line bg-surface px-3 text-base text-ink placeholder:text-ink-faint"
        />
      </label>

      <label className="block">
        <span className="block text-sm font-medium text-ink">Journey</span>
        <select
          name="leg"
          defaultValue="ARRIVE_PARIS"
          className="mt-1 min-h-12 w-full rounded-[--radius-control] border border-line bg-surface px-3 text-base text-ink"
        >
          {LEGS.map((leg) => (
            <option key={leg.value} value={leg.value}>
              {leg.label}
            </option>
          ))}
        </select>
      </label>

      <label className="block">
        <span className="block text-sm font-medium text-ink">Travelling by</span>
        <select
          name="mode"
          defaultValue="CONTAINER"
          className="mt-1 min-h-12 w-full rounded-[--radius-control] border border-line bg-surface px-3 text-base text-ink"
        >
          {MODES.map((mode) => (
            <option key={mode.value} value={mode.value}>
              {mode.label}
            </option>
          ))}
        </select>
      </label>

      {state.message && !state.ok && (
        <p role="alert" className="text-sm font-medium text-danger">
          {state.message}
        </p>
      )}

      <div className="flex gap-3">
        <CreateButton />
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="min-h-12 rounded-[--radius-control] border border-line px-4 text-sm font-medium text-ink-soft"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function CreateButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="min-h-12 flex-1 rounded-[--radius-control] bg-brand px-4 text-base font-medium text-white disabled:opacity-60"
    >
      {pending ? "Creating…" : "Create shipment"}
    </button>
  );
}
