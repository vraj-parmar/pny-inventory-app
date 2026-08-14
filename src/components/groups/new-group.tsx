"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";

import { createGroupAction } from "@/app/(app)/groups/actions";

/**
 * Creating a group.
 *
 * The lead SID is a hard requirement and a hard block: the directory is
 * authoritative, so an SID that is not in it cannot lead a group and there is
 * no override path (docs/10, A-09).
 */
export function NewGroup() {
  const [state, formAction] = useActionState(createGroupAction, { ok: true });
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-12 w-full items-center justify-center rounded-[--radius-control] bg-brand px-5 text-base font-medium text-white"
      >
        New group
      </button>
    );
  }

  return (
    <form
      action={formAction}
      className="rounded-[--radius-card] border border-line bg-surface p-5"
    >
      <h2 className="text-base font-semibold text-ink">New group</h2>

      {state.message && !state.ok && (
        <p
          role="alert"
          className="mt-4 rounded-[--radius-control] border border-danger/30 bg-danger-soft p-3 text-sm text-danger"
        >
          {state.message}
        </p>
      )}

      <div className="mt-4 space-y-4">
        <label className="block">
          <span className="block text-sm font-medium text-ink">Group name</span>
          <input
            name="name"
            required
            maxLength={120}
            placeholder="e.g. Bal Mandal — Coach 3"
            className="mt-1.5 min-h-12 w-full rounded-[--radius-control] border border-line bg-surface px-3.5 text-base text-ink placeholder:text-ink-faint"
          />
        </label>

        <label className="block">
          <span className="block text-sm font-medium text-ink">Lead SID</span>
          <span className="mt-0.5 block text-sm text-ink-soft">
            They collect for the group and are responsible for returning it.
          </span>
          <input
            name="leadSid"
            required
            inputMode="numeric"
            maxLength={20}
            className="mt-1.5 min-h-12 w-full rounded-[--radius-control] border border-line bg-surface px-3.5 text-base text-ink"
          />
        </label>

        <label className="block">
          <span className="block text-sm font-medium text-ink">Gender</span>
          <select
            name="gender"
            defaultValue="GENTS"
            className="mt-1.5 min-h-12 w-full rounded-[--radius-control] border border-line bg-surface px-3.5 text-base text-ink"
          >
            <option value="GENTS">Gents</option>
            <option value="LADIES">Ladies</option>
          </select>
        </label>

        <label className="block">
          <span className="block text-sm font-medium text-ink">
            Notes <span className="text-ink-faint">(optional)</span>
          </span>
          <textarea
            name="notes"
            rows={2}
            maxLength={2000}
            className="mt-1.5 w-full rounded-[--radius-control] border border-line bg-surface px-3.5 py-3 text-base text-ink"
          />
        </label>
      </div>

      <div className="mt-5 flex gap-3">
        <Submit />
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="flex min-h-12 items-center rounded-[--radius-control] border border-line px-5 text-base font-medium text-ink-soft"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function Submit() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="flex min-h-12 flex-1 items-center justify-center rounded-[--radius-control] bg-brand px-5 text-base font-medium text-white disabled:opacity-60"
    >
      {pending ? "Creating…" : "Create group"}
    </button>
  );
}
