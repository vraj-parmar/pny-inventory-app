"use client";

import { useState } from "react";

import type { AuditEntry } from "@/lib/services/audit-view";

/**
 * One audit entry, expandable to its payload.
 *
 * The payload is rendered as-is rather than prettified per action: an audit
 * reader needs to see what was actually stored, not an interpretation of it.
 * There are no phone numbers in it to worry about — the reveal is logged as an
 * EVENT, never with the value (docs/13-audit-and-privacy.md).
 */
export function AuditRow({ entry }: { entry: AuditEntry }) {
  const [open, setOpen] = useState(false);
  const hasData = entry.data !== null && entry.data !== undefined;

  const tone =
    entry.outcome === "DENIED"
      ? "border-danger/30 bg-danger-soft"
      : entry.outcome === "FAILURE"
        ? "border-warn/30 bg-warn-soft"
        : "border-line bg-surface";

  return (
    <li className={`rounded-[--radius-card] border p-4 ${tone}`}>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1">
          <p className="text-sm text-ink">{entry.summary}</p>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-soft">
            <span className="tabular">
              {entry.at.toLocaleString("en-GB", {
                timeZone: "Europe/Paris",
                dateStyle: "short",
                timeStyle: "medium",
              })}
            </span>
            <span className="text-ink-faint">·</span>
            <span className="font-mono">{entry.action}</span>
            {entry.actorEmail && (
              <>
                <span className="text-ink-faint">·</span>
                <span>{entry.actorEmail}</span>
              </>
            )}
            {entry.subjectPersonSid && (
              <>
                <span className="text-ink-faint">·</span>
                <span className="tabular font-mono">SID {entry.subjectPersonSid}</span>
              </>
            )}
            {entry.outcome !== "SUCCESS" && (
              <>
                <span className="text-ink-faint">·</span>
                <span className="font-semibold">{entry.outcome}</span>
              </>
            )}
          </p>
        </div>

        {hasData && (
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            aria-expanded={open}
            className="min-h-9 shrink-0 rounded-[--radius-control] border border-line bg-surface px-3 text-xs font-medium text-ink-soft"
          >
            {open ? "Hide" : "Details"}
          </button>
        )}
      </div>

      {open && hasData && (
        <pre className="mt-3 overflow-x-auto rounded-[--radius-control] border border-line bg-surface-sunken p-3 text-xs text-ink">
          {JSON.stringify(entry.data, null, 2)}
        </pre>
      )}
    </li>
  );
}
