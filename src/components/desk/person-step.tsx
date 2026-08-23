"use client";

import { useState, useTransition } from "react";

import {
  revealPhoneAction,
  setPhoneAction,
} from "@/app/(app)/desk/check-out/actions";
import type { PersonSummary } from "@/lib/services/people";

/**
 * Identity confirmation and contact details (FR-10, FR-12, FR-14, FR-15).
 *
 * The name is shown large so the volunteer can read it back. The phone number
 * is NOT here until asked for — the person object carries a `hasPhone` boolean
 * and nothing else, and revealing costs one audited request.
 */
export function PersonStep({
  person,
  onConfirm,
  onBack,
  children,
}: {
  person: PersonSummary;
  onConfirm: () => void;
  onBack: () => void;
  /**
   * Slotted between the identity card and the confirm button — what they are
   * due, and which day they have come for. It belongs here rather than after
   * the button: confirming before choosing the day is the wrong order to read
   * the screen in.
   */
  children?: React.ReactNode;
}) {
  const [phone, setPhoneValue] = useState<string | null>(null);
  const [editing, setEditing] = useState(!person.hasPhone);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [hasPhone, setHasPhone] = useState(person.hasPhone);
  const [pending, startTransition] = useTransition();

  const reveal = () =>
    startTransition(async () => {
      setError(null);
      const result = await revealPhoneAction(person.sid);
      if (result.ok) setPhoneValue(result.data.phone);
      else setError(result.message);
    });

  const save = () =>
    startTransition(async () => {
      setError(null);
      const result = await setPhoneAction(person.sid, draft);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setHasPhone(draft.trim() !== "");
      setPhoneValue(draft.trim() || null);
      setEditing(false);
    });

  return (
    <div className="space-y-4">
      <section className="rounded-card border border-line bg-surface p-5">
        <p className="tabular text-sm font-medium text-ink-soft">SID {person.sid}</p>
        {person.isTemporary && (
          <span className="mt-1 inline-flex items-center rounded-full border border-warn/30 bg-warn-soft px-2.5 py-0.5 text-xs font-medium text-warn">
            Temporary ID — not in the directory
          </span>
        )}
        <h2 className="mt-1 text-2xl font-semibold tracking-tight text-ink">
          {person.fullName}
        </h2>
        <p className="mt-2 text-sm text-ink-soft">
          {person.outstandingItems === 0
            ? "Nothing currently out"
            : `${person.outstandingItems} item${person.outstandingItems === 1 ? "" : "s"} currently out`}
        </p>
      </section>

      <section className="rounded-card border border-line bg-surface p-5">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
          Contact number
        </h3>

        {editing ? (
          <div className="mt-3 space-y-3">
            {!hasPhone && (
              <p className="text-sm text-ink-soft">
                No number on record. Please ask for one — it is how they get
                chased if something is not returned.
              </p>
            )}
            <input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              inputMode="tel"
              autoComplete="tel"
              placeholder="+33 6 12 34 56 78"
              className="min-h-12 w-full rounded-control border border-line bg-surface px-3.5 text-base text-ink placeholder:text-ink-faint"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={save}
                disabled={pending}
                className="min-h-11 flex-1 rounded-control bg-ink px-4 text-sm font-medium text-white disabled:opacity-60"
              >
                {pending ? "Saving…" : "Save number"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditing(false);
                  setError(null);
                }}
                className="min-h-11 rounded-control border border-line px-4 text-sm font-medium text-ink-soft"
              >
                {hasPhone ? "Cancel" : "Skip"}
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            {phone ? (
              <span className="tabular text-lg font-medium text-ink">{phone}</span>
            ) : (
              <span className="text-sm text-ink-faint">Hidden</span>
            )}

            {!phone && (
              <button
                type="button"
                onClick={reveal}
                disabled={pending}
                className="min-h-11 rounded-control border border-line px-4 text-sm font-medium text-ink disabled:opacity-60"
              >
                {pending ? "…" : "Show number"}
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setDraft(phone ?? "");
                setEditing(true);
              }}
              className="min-h-11 rounded-control border border-line px-4 text-sm font-medium text-ink-soft"
            >
              {hasPhone ? "Edit" : "Add a number"}
            </button>
          </div>
        )}

        {phone && (
          <p className="mt-2 text-xs text-ink-faint">
            This view was recorded in the audit log.
          </p>
        )}

        {error && (
          <p role="alert" className="mt-2 text-sm font-medium text-danger">
            {error}
          </p>
        )}
      </section>

      {children}

      <div className="flex gap-3">
        <button
          type="button"
          onClick={onConfirm}
          className="min-h-14 flex-1 rounded-control bg-brand px-5 text-base font-semibold text-white"
        >
          Yes, this is them — choose items
        </button>
        <button
          type="button"
          onClick={onBack}
          className="min-h-14 rounded-control border border-line px-4 text-base font-medium text-ink-soft"
        >
          Back
        </button>
      </div>
    </div>
  );
}
