"use client";

import { useState, useTransition } from "react";

import type { BackupRunResult } from "@/app/(app)/backup-actions";
import { runBackupAction } from "@/app/(app)/backup-actions";

/**
 * "Refresh the backup Sheet" — the manual replacement for the schedule.
 *
 * The mirror no longer runs on a timer, so this button is the ONLY thing that
 * refreshes the Sheet. That makes two things load-bearing:
 *
 *  - it must say how stale the copy currently is, right next to itself, or
 *    nobody knows whether pressing it matters;
 *  - it must report what it actually did, because a button that silently
 *    succeeds is a button people press twice and then stop trusting.
 *
 * A run takes a few seconds against the full directory, so the pending state is
 * explicit rather than a spinner that could be mistaken for a hung page.
 */
export function RunBackup({ ageMinutes }: { ageMinutes: number | null }) {
  const [result, setResult] = useState<BackupRunResult | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <div className="mt-3">
      <button
        type="button"
        onClick={() =>
          startTransition(async () => {
            setResult(null);
            setResult(await runBackupAction());
          })
        }
        disabled={pending}
        className="min-h-11 rounded-[--radius-control] bg-brand px-4 text-sm font-medium text-white disabled:opacity-60"
      >
        {pending ? "Refreshing the Sheet…" : "Refresh the backup Sheet"}
      </button>

      {pending && (
        <p className="mt-2 text-sm text-ink-soft">
          Writing every tab. This takes a few seconds — leave the page open.
        </p>
      )}

      {result && !pending && (
        <p
          role={result.ok ? "status" : "alert"}
          className={`mt-2 rounded-[--radius-control] border p-2.5 text-sm ${
            result.ok
              ? "border-ok/30 bg-ok-soft text-ok"
              : "border-danger/30 bg-danger-soft text-danger"
          }`}
        >
          {result.ok
            ? `Done — ${result.tabs} tabs, ${result.rows.toLocaleString()} rows, in ${(result.durationMs / 1000).toFixed(1)}s.`
            : result.message}
        </p>
      )}

      {!pending && !result && ageMinutes !== null && ageMinutes > 60 && (
        <p className="mt-2 text-sm text-ink-soft">
          Nothing refreshes this on its own any more. If the app went down right
          now, the Sheet would be {formatAge(ageMinutes)} out of date.
        </p>
      )}
    </div>
  );
}

function formatAge(minutes: number): string {
  if (minutes < 120) return `${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} hours`;
  return `${Math.floor(hours / 24)} days`;
}
