"use client";

import { useState } from "react";

/**
 * One export, with its date range if it has one.
 *
 * The download is a plain link to a route handler rather than an action —
 * the browser handles the file, and a link survives a slow generation without
 * any spinner state to get wrong.
 *
 * The contact export gets an explicit confirmation. It is the only export
 * carrying phone numbers, and bulk extraction should be a decision rather than
 * a convenience (docs/17-backup-and-exports.md).
 */
export function ExportCard({
  kind,
  label,
  description,
  dateRanged,
  containsPhones,
  today,
}: {
  kind: string;
  label: string;
  description: string;
  dateRanged: boolean;
  containsPhones: boolean;
  today: string;
}) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [confirmed, setConfirmed] = useState(false);

  const search = new URLSearchParams();
  if (dateRanged && from) search.set("from", from);
  if (dateRanged && to) search.set("to", to);
  const query = search.toString();
  const href = `/api/export/${kind}${query ? `?${query}` : ""}`;

  // A range the wrong way round produces an empty file that looks like "no
  // data" — block it, and disable the download while it is showing.
  const backwards = dateRanged && from !== "" && to !== "" && from > to;

  return (
    <li
      className={`rounded-[--radius-card] border p-5 ${
        containsPhones ? "border-warn/40 bg-warn-soft" : "border-line bg-surface"
      }`}
    >
      <h2 className="font-semibold text-ink">{label}</h2>
      <p className="mt-1 text-sm text-ink-soft">{description}</p>

      {dateRanged && (
        <div className="mt-3 flex flex-wrap gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-ink-soft">From</span>
            <input
              type="date"
              value={from}
              max={today}
              onChange={(event) => setFrom(event.target.value)}
              className={fieldClass}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs font-medium text-ink-soft">To</span>
            <input
              type="date"
              value={to}
              max={today}
              onChange={(event) => setTo(event.target.value)}
              className={fieldClass}
            />
          </label>
        </div>
      )}

      {dateRanged && (
        <p className="mt-2 text-xs text-ink-faint">
          Leave both blank for everything.
        </p>
      )}

      {backwards && (
        <p
          role="alert"
          className="mt-3 rounded-[--radius-control] border border-danger/30 bg-danger-soft p-2.5 text-sm text-danger"
        >
          The start date is after the end date, so this would export nothing.
        </p>
      )}

      {containsPhones && !confirmed ? (
        <div className="mt-4">
          <p className="text-sm font-medium text-warn">
            This file contains phone numbers. Once downloaded the app cannot
            recall it, and the download is recorded against your name.
          </p>
          <button
            type="button"
            onClick={() => setConfirmed(true)}
            className="mt-3 min-h-11 rounded-[--radius-control] border border-warn/40 bg-surface px-4 text-sm font-medium text-warn"
          >
            I understand — show the download
          </button>
        </div>
      ) : backwards ? (
        <span
          aria-disabled="true"
          className="mt-4 inline-flex min-h-11 cursor-not-allowed items-center rounded-[--radius-control] bg-brand px-4 text-sm font-medium text-white opacity-50"
        >
          Download .xlsx
        </span>
      ) : (
        <a
          href={href}
          download
          className="mt-4 inline-flex min-h-11 items-center rounded-[--radius-control] bg-brand px-4 text-sm font-medium text-white"
        >
          Download .xlsx
        </a>
      )}
    </li>
  );
}

const fieldClass =
  "min-h-11 rounded-[--radius-control] border border-line bg-surface px-3 text-sm text-ink";
