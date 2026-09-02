"use client";

import { useState, useTransition } from "react";

import { setPhoneAction } from "@/app/(app)/actions";
import { PhoneNumber } from "@/components/phone-number";
import { Button } from "@/components/ui/button";
import { Card, Notice } from "@/components/ui/card";

/**
 * Checking the contact number, every single collection.
 *
 * A WRONG NUMBER IS AN ITEM NOBODY CAN CHASE. Everything the overdue list can
 * do ends at a phone call, so the moment to catch a bad number is while the
 * person is standing at the desk — not three days later when the props have not
 * come back and the number rings out.
 *
 * So this BLOCKS the collection until it has been dealt with. A blank number
 * must be entered; an existing one must be looked at and confirmed. Confirming
 * is one tap and the common case; correcting is two fields.
 *
 * The number is shown outright rather than behind a reveal. Reaching this
 * screen already means desk access, so a tap-to-see added a step without adding
 * a control — and a volunteer cannot confirm a number they cannot read.
 * Confirming writes nothing; CHANGING it is audited, because that changes the
 * database.
 */
export function PhoneCheck({
  sid,
  firstName,
  phone,
  confirmed,
  onConfirmed,
}: {
  sid: string;
  firstName: string;
  phone: string | null;
  confirmed: boolean;
  onConfirmed: (phone: string) => void;
}) {
  const [editing, setEditing] = useState(phone === null);
  const [value, setValue] = useState(phone ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const save = () =>
    startTransition(async () => {
      setError(null);
      const trimmed = value.trim();
      if (trimmed.length < 4) {
        setError("That is too short to be a phone number.");
        return;
      }

      const result = await setPhoneAction(sid, trimmed);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setEditing(false);
      onConfirmed(trimmed);
    });

  if (confirmed && !editing) {
    return (
      <Card tone="ok" padding="sm">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-ink">Number checked</p>
            {/* Tappable ONCE THE GATE IS PASSED. The "is this right?" state
                below stays plain text on purpose: its job is to be read out
                loud, and a link there invites a tap that drops a volunteer
                into WhatsApp in the middle of a collection. */}
            <PhoneNumber phone={value} className="mt-0.5" />
          </div>
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="min-h-11 shrink-0 px-2 text-sm font-medium text-brand"
          >
            Change
          </button>
        </div>
      </Card>
    );
  }

  if (editing) {
    return (
      <Card tone={phone === null ? "warn" : "plain"} padding="sm">
        <p className="text-sm font-medium text-ink">
          {phone === null
            ? `No number on record for ${firstName}`
            : `Correct the number for ${firstName}`}
        </p>
        <p className="mt-1 text-sm text-ink-soft">
          {phone === null
            ? "One is needed before they take anything — without it nothing they hold can be chased."
            : "This replaces what is on record."}
        </p>

        <input
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            if (error) setError(null);
          }}
          inputMode="tel"
          autoComplete="tel"
          placeholder="Contact number"
          aria-label="Contact number"
          aria-invalid={error !== null}
          className="tabular mt-3 min-h-12 w-full rounded-control border border-line bg-surface px-3.5 text-base text-ink"
        />

        {error && <Notice className="mt-2">{error}</Notice>}

        <div className="mt-3 flex gap-2">
          <Button onClick={save} disabled={pending || value.trim() === ""}>
            {pending ? "Saving…" : "Save the number"}
          </Button>
          {phone !== null && (
            <Button
              variant="outline"
              onClick={() => {
                setValue(phone);
                setEditing(false);
                setError(null);
              }}
            >
              Cancel
            </Button>
          )}
        </div>
      </Card>
    );
  }

  return (
    <Card tone="info" padding="sm">
      <p className="text-sm font-medium text-ink">Is this number right?</p>
      <p className="tabular mt-1 font-mono text-xl text-ink">{value}</p>
      <p className="mt-1 text-sm text-ink-soft">
        Read it back to {firstName}. It is the only way to reach them about
        anything they take.
      </p>

      <div className="mt-3 flex gap-2">
        <Button onClick={() => onConfirmed(value)}>Yes, that is right</Button>
        <Button variant="outline" onClick={() => setEditing(true)}>
          No, change it
        </Button>
      </div>
    </Card>
  );
}
