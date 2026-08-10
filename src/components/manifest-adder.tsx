"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";

import type { ActionState } from "@/app/(app)/transit/actions";
import { addManifestLineAction } from "@/app/(app)/transit/actions";

/** Adds an item to a shipment's manifest. */
export function ManifestAdder({
  shipmentId,
  items,
}: {
  shipmentId: string;
  items: Array<{ id: string; code: string; name: string }>;
}) {
  const [state, action] = useActionState<ActionState, FormData>(
    addManifestLineAction,
    { ok: true },
  );
  const [open, setOpen] = useState(false);

  if (items.length === 0) {
    return (
      <p className="text-sm text-ink-faint">
        Every item in the catalogue is already on this manifest.
      </p>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-12 w-full items-center justify-center rounded-[--radius-control] border border-dashed border-line-strong bg-surface px-4 text-sm font-medium text-ink-soft"
      >
        + Add an item to the manifest
      </button>
    );
  }

  return (
    <form
      action={action}
      className="space-y-3 rounded-[--radius-card] border border-line bg-surface p-4"
    >
      <input type="hidden" name="shipmentId" value={shipmentId} />

      <label className="block">
        <span className="block text-sm font-medium text-ink">Item</span>
        <select
          name="itemId"
          required
          defaultValue=""
          className="mt-1 min-h-12 w-full rounded-[--radius-control] border border-line bg-surface px-3 text-base text-ink"
        >
          <option value="" disabled>
            Choose an item…
          </option>
          {items.map((item) => (
            <option key={item.id} value={item.id}>
              {item.code} — {item.name}
            </option>
          ))}
        </select>
      </label>

      <label className="block">
        <span className="block text-sm font-medium text-ink">Expected quantity</span>
        <input
          name="expectedQty"
          type="number"
          inputMode="numeric"
          min={0}
          required
          defaultValue={1}
          className="mt-1 min-h-12 w-full rounded-[--radius-control] border border-line bg-surface px-3 text-base text-ink"
        />
      </label>

      {state.message && !state.ok && (
        <p role="alert" className="text-sm font-medium text-danger">
          {state.message}
        </p>
      )}

      <div className="flex gap-3">
        <AddButton />
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="min-h-12 rounded-[--radius-control] border border-line px-4 text-sm font-medium text-ink-soft"
        >
          Done
        </button>
      </div>
    </form>
  );
}

function AddButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="min-h-12 flex-1 rounded-[--radius-control] bg-brand px-4 text-sm font-medium text-white disabled:opacity-60"
    >
      {pending ? "Adding…" : "Add to manifest"}
    </button>
  );
}
