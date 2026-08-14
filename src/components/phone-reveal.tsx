"use client";

import { useState, useTransition } from "react";

import type { RevealContext } from "@/lib/actions/phone";
import { revealPhoneAction } from "@/lib/actions/phone";

/**
 * The ONLY component permitted to display a phone number
 * (docs/13-audit-and-privacy.md).
 *
 * Carries a rule, not styling: the number is fetched on demand through the
 * audited reveal, held for this interaction only, and never cached or stored.
 *
 * There is deliberately NO bulk reveal on the chase list. Chasing twenty
 * people means twenty deliberate, logged actions — a screen that hands over
 * every number at once is a contact-list export wearing a different hat.
 */
export function PhoneReveal({
  sid,
  hasPhone,
  context,
}: {
  sid: string;
  hasPhone: boolean;
  /** Why this screen is asking. Recorded in the audit row. */
  context: RevealContext;
}) {
  const [phone, setPhone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (!hasPhone) {
    return <span className="text-xs text-ink-faint">No number on record</span>;
  }

  if (phone) {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <a
          href={`tel:${phone.replace(/\s/g, "")}`}
          className="tabular text-sm font-semibold text-brand underline"
        >
          {phone}
        </a>
        <span className="text-xs text-ink-faint">recorded in the audit log</span>
      </span>
    );
  }

  return (
    <span className="flex items-center gap-2">
      <button
        type="button"
        onClick={() =>
          startTransition(async () => {
            setError(null);
            const result = await revealPhoneAction(sid, context);
            if (result.ok) setPhone(result.data.phone);
            else setError(result.message);
          })
        }
        disabled={pending}
        className="min-h-9 rounded-[--radius-control] border border-line bg-surface px-3 text-xs font-medium text-ink disabled:opacity-60"
      >
        {pending ? "…" : "Show number"}
      </button>
      {error && <span className="text-xs font-medium text-danger">{error}</span>}
    </span>
  );
}
