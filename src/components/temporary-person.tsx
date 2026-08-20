"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";

import type { IssueResult } from "@/app/(app)/admin/temporary/actions";
import {
  issueTemporarySidAction,
  retireTemporaryAction,
} from "@/app/(app)/admin/temporary/actions";
import type { PersonSummary } from "@/lib/services/people";

/**
 * Issuing a temporary SID (FR-11a).
 *
 * The whole screen is built around one fact: **they do not know their own SID
 * and cannot be looked up without it.** So the number is shown large the moment
 * it exists, for the admin to read out and write down. The email is a second
 * copy; if it never arrives, nothing is lost.
 *
 * The form asks for more than a directory person ever provides — a phone AND an
 * address AND a reason. That is deliberate. This is an override of the rule
 * that the directory is authoritative, and it is defensible only because the
 * person stays chaseable and the record stays reconcilable.
 */
export function IssueTemporarySid() {
  const [result, formAction] = useActionState<IssueResult | null, FormData>(
    issueTemporarySidAction,
    null,
  );
  const [open, setOpen] = useState(false);

  if (result?.ok) {
    return (
      <section className="rounded-[--radius-card] border border-ok/30 bg-ok-soft p-5">
        <h2 className="text-sm font-semibold text-ok">
          Temporary ID issued to {result.fullName}
        </h2>

        {/* Large, selectable, and the point of the screen. */}
        <p className="tabular mt-3 select-all font-mono text-4xl font-bold tracking-tight text-ink">
          {result.sid}
        </p>

        <p className="mt-3 text-sm text-ink">
          <strong>Read this out to them and write it down.</strong> They cannot
          collect anything without it, and the desk cannot look them up by name.
        </p>
        <p className="mt-1 text-sm text-ink-soft">
          {result.emailed
            ? "A copy has been emailed to them as well."
            : "No email was sent — tell them the number now."}
        </p>

        <button
          type="button"
          onClick={() => setOpen(false)}
          className="mt-4 min-h-11 rounded-[--radius-control] bg-brand px-4 text-sm font-medium text-white"
        >
          Done
        </button>
      </section>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-12 w-full items-center justify-center rounded-[--radius-control] bg-brand px-5 text-base font-medium text-white"
      >
        Issue a temporary ID
      </button>
    );
  }

  return (
    <form
      action={formAction}
      className="rounded-[--radius-card] border border-line bg-surface p-5"
    >
      <h2 className="text-base font-semibold text-ink">Issue a temporary ID</h2>
      <p className="mt-1 text-sm text-ink-soft">
        For somebody who is not in the directory. The directory is still the
        authority — this is an exception, it is recorded as one, and it needs a
        reason.
      </p>

      {result && !result.ok && (
        <p
          role="alert"
          className="mt-4 rounded-[--radius-control] border border-danger/30 bg-danger-soft p-3 text-sm text-danger"
        >
          {result.message}
        </p>
      )}

      <div className="mt-4 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="First name" error={result?.ok ? undefined : result?.fields?.["firstName"]}>
            <input name="firstName" required maxLength={100} className={input} />
          </Field>
          <Field label="Surname" error={result?.ok ? undefined : result?.fields?.["surname"]}>
            <input name="surname" required maxLength={100} className={input} />
          </Field>
        </div>

        <Field
          label="Gents or Ladies"
          hint="Decides who can serve them. There is no third option, and it cannot be left blank."
        >
          <select name="gender" defaultValue="GENTS" className={input}>
            <option value="GENTS">Gents</option>
            <option value="LADIES">Ladies</option>
          </select>
        </Field>

        <Field
          label="Contact number"
          hint="Required. Without it there is no way to chase anything they take."
          error={result?.ok ? undefined : result?.fields?.["phone"]}
        >
          <input name="phone" required inputMode="tel" className={input} />
        </Field>

        <Field
          label="Email address"
          hint="Required. They do not know their ID, so this is how they get a copy of it."
          error={result?.ok ? undefined : result?.fields?.["email"]}
        >
          <input name="email" type="email" required inputMode="email" className={input} />
        </Field>

        <Field
          label="Why are they not in the directory?"
          hint="Recorded permanently. This is what lets somebody match them to a real record afterwards."
          error={result?.ok ? undefined : result?.fields?.["reason"]}
        >
          <textarea name="reason" required rows={2} maxLength={500} className={`${input} py-3`} />
        </Field>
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

/** Closing one out once it has been matched to a real record. */
export function RetireTemporary({ person }: { person: PersonSummary }) {
  const [result, formAction] = useActionState(retireTemporaryAction, null);
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="min-h-11 text-sm font-medium text-danger"
      >
        Retire
      </button>
    );
  }

  return (
    <form action={formAction} className="mt-3 w-full">
      <input type="hidden" name="sid" value={person.sid} />

      <p className="text-sm text-ink">
        Retire {person.fullName}? They stop being servable. Nothing is deleted —
        their loans and history stay exactly as they are.
      </p>

      {result && !result.ok && (
        <p role="alert" className="mt-2 text-sm font-medium text-danger">
          {result.message}
        </p>
      )}

      <input
        name="reason"
        required
        placeholder="Why — e.g. matched to SID 1234"
        className={`${input} mt-2`}
      />

      <div className="mt-2 flex gap-2">
        <RetireSubmit />
        <button
          type="button"
          onClick={() => setConfirming(false)}
          className="min-h-11 rounded-[--radius-control] border border-line px-4 text-sm font-medium text-ink-soft"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

const input =
  "min-h-12 w-full rounded-[--radius-control] border border-line bg-surface px-3.5 text-base text-ink placeholder:text-ink-faint";

function Submit() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="flex min-h-12 flex-1 items-center justify-center rounded-[--radius-control] bg-brand px-5 text-base font-medium text-white disabled:opacity-60"
    >
      {pending ? "Issuing…" : "Issue the ID"}
    </button>
  );
}

function RetireSubmit() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="min-h-11 rounded-[--radius-control] bg-danger px-4 text-sm font-medium text-white disabled:opacity-60"
    >
      {pending ? "…" : "Yes, retire"}
    </button>
  );
}

function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string[] | undefined;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="block text-sm font-medium text-ink">{label}</span>
      {hint && <span className="mt-0.5 block text-sm text-ink-soft">{hint}</span>}
      <span className="mt-1.5 block">{children}</span>
      {error && error.length > 0 && (
        <span role="alert" className="mt-1 block text-sm font-medium text-danger">
          {error.join(". ")}
        </span>
      )}
    </label>
  );
}
