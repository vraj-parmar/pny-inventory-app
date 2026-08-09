"use client";

import { useActionState, useRef, useState } from "react";
import { useFormStatus } from "react-dom";

import type { ImportKind, PreviewState } from "@/app/(app)/admin/import/actions";
import { applyImportAction, previewImportAction } from "@/app/(app)/admin/import/actions";

/**
 * Import panel: choose a file, preview, then apply (FR-112).
 *
 * The File stays in browser state so preview and apply use the SAME selection
 * without asking the user to pick it twice. That matters: re-selecting between
 * the two steps invites picking a different file than the one that was
 * reviewed, which would defeat the whole point of a dry run.
 */

interface PlanRow {
  rowNumber: number;
  action: "create" | "update" | "unchanged";
  changes: string[];
  warnings: string[];
  sid?: string;
  code?: string;
  firstName?: string;
  surname?: string;
  name?: string;
}

export function ImportPanel({
  kind,
  title,
  description,
  columns,
}: {
  kind: ImportKind;
  title: string;
  description: string;
  columns: { required: string[]; optional: string[] };
}) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, previewAction] = useActionState<PreviewState, FormData>(
    previewImportAction,
    { status: "idle" },
  );
  const [applied, applyAction] = useActionState<PreviewState, FormData>(
    applyImportAction,
    { status: "idle" },
  );
  const inputRef = useRef<HTMLInputElement>(null);

  const state = applied.status !== "idle" ? applied : preview;
  const plan = preview.status === "previewed" ? preview.plan : undefined;
  const rows = (plan?.rows ?? []) as PlanRow[];
  const errors = plan?.errors ?? [];
  const canApply =
    preview.status === "previewed" &&
    errors.length === 0 &&
    (plan?.counts.create ?? 0) + (plan?.counts.update ?? 0) > 0 &&
    applied.status !== "applied";

  return (
    <section className="rounded-[--radius-card] border border-line bg-surface p-5">
      <h2 className="text-lg font-semibold text-ink">{title}</h2>
      <p className="mt-1 text-sm text-ink-soft">{description}</p>

      <details className="mt-3 text-sm">
        <summary className="cursor-pointer font-medium text-brand">
          What columns does the file need?
        </summary>
        <div className="mt-2 space-y-1.5 text-ink-soft">
          <p>
            <strong className="text-ink">Required:</strong> {columns.required.join(", ")}
          </p>
          <p>
            <strong className="text-ink">Optional:</strong> {columns.optional.join(", ")}
          </p>
          <p className="text-ink-faint">
            CSV or .xlsx. Column order does not matter and extra columns are
            ignored. Headers are matched on their text.
          </p>
        </div>
      </details>

      <form action={previewAction} className="mt-4 space-y-3">
        <input type="hidden" name="kind" value={kind} />


        <input
          ref={inputRef}
          type="file"
          name="file"
          accept=".csv,.xlsx,.xlsm,text/csv"
          required
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          className="block w-full text-sm text-ink file:mr-3 file:min-h-11 file:rounded-[--radius-control] file:border-0 file:bg-brand-soft file:px-4 file:text-sm file:font-medium file:text-brand"
        />
        <SubmitButton
          label="Preview changes"
          pendingLabel="Reading file…"
          disabled={!file}
          variant="secondary"
        />
      </form>

      {state.status === "error" && (
        <div
          role="alert"
          className="mt-4 rounded-[--radius-control] border border-danger/30 bg-danger-soft p-3 text-sm text-danger"
        >
          {state.message}
        </div>
      )}

      {applied.status === "applied" && (
        <div
          role="status"
          className="mt-4 rounded-[--radius-control] border border-ok/30 bg-ok-soft p-3 text-sm text-ok"
        >
          <strong>Imported.</strong> {applied.applied?.created} created,{" "}
          {applied.applied?.updated} updated, {applied.applied?.unchanged} unchanged.
        </div>
      )}

      {plan && applied.status !== "applied" && (
        <div className="mt-5 space-y-4">
          <div className="grid grid-cols-4 gap-2">
            <Count label="New" value={plan.counts.create} tone="ok" />
            <Count label="Updated" value={plan.counts.update} tone="info" />
            <Count label="Unchanged" value={plan.counts.unchanged} tone="muted" />
            <Count label="Errors" value={plan.counts.error} tone="danger" />
          </div>

          {plan.warnings.length > 0 && (
            <ul className="space-y-1 rounded-[--radius-control] border border-warn/30 bg-warn-soft p-3 text-sm text-warn">
              {plan.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}

          {errors.length > 0 && (
            <div className="rounded-[--radius-control] border border-danger/30 bg-danger-soft p-3">
              <p className="text-sm font-semibold text-danger">
                {errors.length} problem{errors.length === 1 ? "" : "s"} — nothing
                will be imported until these are fixed.
              </p>
              <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto text-sm text-ink-soft">
                {errors.slice(0, 50).map((error) => (
                  <li key={`${error.rowNumber}-${error.message}`}>
                    <span className="tabular font-medium text-ink">
                      Row {error.rowNumber}:
                    </span>{" "}
                    {error.message}
                  </li>
                ))}
                {errors.length > 50 && (
                  <li className="text-ink-faint">…and {errors.length - 50} more</li>
                )}
              </ul>
            </div>
          )}

          <ChangePreview rows={rows} />

          {canApply && (
            <form action={applyAction}>
              <input type="hidden" name="kind" value={kind} />
              {/* Same File object the preview used — never re-picked. */}
              <FileCarrier file={file} />
              <SubmitButton
                label={`Apply — ${plan.counts.create} new, ${plan.counts.update} updated`}
                pendingLabel="Importing…"
                disabled={!file}
              />
            </form>
          )}

          {preview.status === "previewed" && errors.length === 0 &&
            plan.counts.create + plan.counts.update === 0 && (
              <p className="text-sm text-ink-soft">
                Nothing to do — every row already matches what is stored.
              </p>
            )}
        </div>
      )}
    </section>
  );
}

/**
 * Re-attaches the already-chosen File to the apply form.
 *
 * A file input cannot be set programmatically for security reasons, so the
 * DataTransfer dance is the supported way to carry a File between two forms.
 */
function FileCarrier({ file }: { file: File | null }) {
  return (
    <input
      type="file"
      name="file"
      hidden
      ref={(node) => {
        if (!node || !file) return;
        const transfer = new DataTransfer();
        transfer.items.add(file);
        node.files = transfer.files;
      }}
    />
  );
}

function ChangePreview({ rows }: { rows: PlanRow[] }) {
  const changing = rows.filter((row) => row.action !== "unchanged");
  const warned = rows.filter((row) => row.warnings.length > 0);
  if (changing.length === 0 && warned.length === 0) return null;

  return (
    <div className="space-y-3">
      {changing.length > 0 && (
        <details open={changing.length <= 15}>
          <summary className="cursor-pointer text-sm font-medium text-brand">
            {changing.length} row{changing.length === 1 ? "" : "s"} will change
          </summary>
          <ul className="mt-2 max-h-72 space-y-1 overflow-y-auto text-sm">
            {changing.slice(0, 100).map((row) => (
              <li key={row.rowNumber} className="flex gap-2">
                <span
                  className={`shrink-0 font-medium ${row.action === "create" ? "text-ok" : "text-info"}`}
                >
                  {row.action === "create" ? "NEW" : "UPD"}
                </span>
                <span className="tabular shrink-0 font-mono text-ink">
                  {row.code ?? row.sid}
                </span>
                <span className="truncate text-ink-soft">
                  {row.name ?? `${row.firstName ?? ""} ${row.surname ?? ""}`.trim()}
                  {row.changes.length > 0 && ` — ${row.changes.join(", ")}`}
                </span>
              </li>
            ))}
            {changing.length > 100 && (
              <li className="text-ink-faint">…and {changing.length - 100} more</li>
            )}
          </ul>
        </details>
      )}

      {warned.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-medium text-warn">
            {warned.length} row{warned.length === 1 ? "" : "s"} with warnings
          </summary>
          <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto text-sm text-ink-soft">
            {warned.slice(0, 50).map((row) => (
              <li key={row.rowNumber}>
                <span className="tabular font-medium text-ink">Row {row.rowNumber}:</span>{" "}
                {row.warnings.join("; ")}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Count({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: "ok" | "info" | "muted" | "danger";
}) {
  const tones = {
    ok: "text-ok",
    info: "text-info",
    muted: "text-ink-faint",
    danger: value > 0 ? "text-danger" : "text-ink-faint",
  };
  return (
    <div className="rounded-[--radius-control] border border-line p-3 text-center">
      <p className={`tabular text-2xl font-semibold ${tones[tone]}`}>{value}</p>
      <p className="text-xs text-ink-soft">{label}</p>
    </div>
  );
}

function SubmitButton({
  label,
  pendingLabel,
  disabled,
  variant = "primary",
}: {
  label: string;
  pendingLabel: string;
  disabled?: boolean;
  variant?: "primary" | "secondary";
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending || disabled}
      className={`flex min-h-12 w-full items-center justify-center rounded-[--radius-control] px-5 text-base font-medium disabled:opacity-50 ${
        variant === "primary"
          ? "bg-brand text-white"
          : "border border-line bg-surface text-ink"
      }`}
    >
      {pending ? pendingLabel : label}
    </button>
  );
}
