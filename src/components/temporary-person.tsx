"use client";

import { useActionState, useEffect, useState } from "react";
import { useFormStatus } from "react-dom";

import type { IssueResult } from "@/app/(app)/people/actions";
import {
  issueTemporarySidAction,
  retireTemporaryAction,
} from "@/app/(app)/people/actions";
import { Button } from "@/components/ui/button";
import { Card, Notice, cardVariants } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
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
/**
 * Issuing a temporary ID.
 *
 * `onIssued` is what makes this usable at the DESK rather than only on an admin
 * page. Somebody standing at the front door with no SID should be typed in and
 * served in one movement — so the desk passes a callback that carries straight
 * on to their new person page, while /people leaves it out and shows the number
 * to read aloud.
 */
export function IssueTemporarySid({ onIssued }: { onIssued?: (sid: string) => void }) {
  const [result, formAction] = useActionState<IssueResult | null, FormData>(
    issueTemporarySidAction,
    null,
  );
  const [open, setOpen] = useState(false);

  /**
   * Hand off IMMEDIATELY when the caller wants it.
   *
   * The desk's next move is always the same — start collecting — so a
   * success card with a button on it is a tap that exists only to be
   * dismissed. The number is not lost by skipping it: the person page shows
   * it permanently, which is also where anybody looks when they come back.
   */
  useEffect(() => {
    if (result?.ok && onIssued) onIssued(result.sid);
  }, [result, onIssued]);

  if (result?.ok) {
    return (
      <Card tone="ok">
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

        {onIssued ? (
          <Button size="sm" onClick={() => onIssued(result.sid)} className="mt-4">
            Carry on to {result.fullName}
          </Button>
        ) : (
          <Button size="sm" onClick={() => setOpen(false)} className="mt-4">
            Done
          </Button>
        )}
      </Card>
    );
  }

  if (!open) {
    return (
      <Button block onClick={() => setOpen(true)}>
        Issue a temporary ID
      </Button>
    );
  }

  return (
    <form action={formAction} className={cardVariants({ tone: "plain", padding: "md" })}>
      <h2 className="text-base font-semibold text-ink">Issue a temporary ID</h2>
      <p className="mt-1 text-sm text-ink-soft">
        For somebody who is not in the directory. The directory is still the
        authority — this is an exception and it is recorded as one, with who
        issued it and when.
      </p>

      {result && !result.ok && <Notice className="mt-4">{result.message}</Notice>}

      <div className="mt-4 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="First name" error={result?.ok ? undefined : result?.fields?.["firstName"]}>
            <Input name="firstName" required maxLength={100} />
          </Field>
          <Field label="Surname" error={result?.ok ? undefined : result?.fields?.["surname"]}>
            <Input name="surname" required maxLength={100} />
          </Field>
        </div>

        <Field
          label="Gents or Ladies"
          hint="Decides who can serve them, so it is picked rather than assumed. There is no third option and it cannot be left blank."
        >
          <Select name="gender" defaultValue="" required>
            <option value="" disabled>
              Choose…
            </option>
            <option value="GENTS">Gents</option>
            <option value="LADIES">Ladies</option>
          </Select>
        </Field>

        <Field
          label="Contact number"
          hint="Required. Without it there is no way to chase anything they take."
          error={result?.ok ? undefined : result?.fields?.["phone"]}
        >
          <Input name="phone" required inputMode="tel" />
        </Field>

        <Field
          label="Visiting from"
          hint="Country. Not being from Paris is the usual reason to be absent from a Paris directory, and it is what lets somebody match them to a real record afterwards."
          error={result?.ok ? undefined : result?.fields?.["country"]}
        >
          <Input name="country" required autoComplete="country-name" />
        </Field>
      </div>

      <div className="mt-5 flex gap-3">
        <Submit />
        <Button variant="outline" onClick={() => setOpen(false)}>
          Cancel
        </Button>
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
      <Button variant="ghostDanger" size="sm" className="px-0" onClick={() => setConfirming(true)}>
        Retire
      </Button>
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

      <Input name="reason" required placeholder="Why — e.g. matched to SID 1234" className="mt-2" />

      <div className="mt-2 flex gap-2">
        <RetireSubmit />
        <Button variant="outline" size="sm" onClick={() => setConfirming(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Submit() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending} className="flex-1">
      {pending ? "Issuing…" : "Issue the ID"}
    </Button>
  );
}

function RetireSubmit() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="danger" size="sm" disabled={pending}>
      {pending ? "…" : "Yes, retire"}
    </Button>
  );
}
