"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";

import {
  applyBoxesAction,
  applyCostumesAction,
  previewBoxesAction,
  previewCostumesAction,
  type BoxPasteState,
  type CostumePasteState,
} from "@/app/(app)/setup/actions";
import { Button } from "@/components/ui/button";
import { Card, Notice } from "@/components/ui/card";
import type { ApplyAllocationsResult } from "@/lib/services/allocations";
import type { SkippedRow } from "@/lib/paste";

/**
 * Paste, preview, apply.
 *
 * THE PREVIEW IS NOT DECORATION. The source sheets are live working documents
 * where most rows are unfinished, so the number that matters is how many were
 * SKIPPED and why. An admin has to be able to see "40 loaded, 108 not ready
 * yet" and judge whether that is the file they meant — a bare success message
 * hides the other 108 entirely.
 *
 * Two thin wrappers rather than one generic component: `useActionState` needs a
 * concrete action to infer its state type, and forcing it generic only moves
 * the problem into a cast.
 */

const BOX_COLUMNS = ["Event", "Box", "Lead SID", "Group", "Code", "Qty"];
const COSTUME_COLUMNS = ["Event", "SID", "Costume"];

export function BoxAllocationPaste() {
  const [previewed, doPreview] = useActionState<BoxPasteState, FormData>(previewBoxesAction, {
    status: "idle",
  });
  const [applied, doApply] = useActionState<BoxPasteState, FormData>(applyBoxesAction, {
    status: "idle",
  });
  const state = applied.status !== "idle" ? applied : previewed;

  return (
    <Shell
      title="Box allocations"
      columns="Event · Box · Lead SID · Group · Item code · Quantity"
      placeholder={
        "Procession Day\t12\t17026\tDrum Group\tP-001\t4\nProcession Day\t12\t17026\tDrum Group\tP-002\t2"
      }
      state={state}
      doPreview={doPreview}
      doApply={doApply}
      headers={BOX_COLUMNS}
      summary={
        state.status === "previewed"
          ? `${state.plan.boxes} box(es), ${state.plan.rows.length} placement(s), ${state.plan.totalUnits} units in total`
          : ""
      }
      cells={
        state.status === "previewed"
          ? state.plan.rows.map((r) => [
              r.event,
              r.boxLabel,
              r.leadSid,
              r.groupName ?? "—",
              r.code,
              String(r.qty),
            ])
          : []
      }
    />
  );
}

export function CostumeAllocationPaste() {
  const [previewed, doPreview] = useActionState<CostumePasteState, FormData>(
    previewCostumesAction,
    { status: "idle" },
  );
  const [applied, doApply] = useActionState<CostumePasteState, FormData>(applyCostumesAction, {
    status: "idle",
  });
  const state = applied.status !== "idle" ? applied : previewed;

  return (
    <Shell
      title="Costume allocations"
      columns="Event · SID · Costume code"
      placeholder={"Procession Day\t17026\t1A1\nProcession Day\t17027\t1A3"}
      state={state}
      doPreview={doPreview}
      doApply={doApply}
      headers={COSTUME_COLUMNS}
      summary={
        state.status === "previewed"
          ? `${state.plan.people} allocation(s) — a person may appear more than once, one line per piece`
          : ""
      }
      cells={
        state.status === "previewed"
          ? state.plan.rows.map((r) => [r.event, r.sid, r.code])
          : []
      }
    />
  );
}

interface ShellState {
  status: "idle" | "previewed" | "applied" | "error";
  paste?: string;
  message?: string;
  result?: ApplyAllocationsResult;
  plan?: { skipped: SkippedRow[]; warnings: string[]; rows: unknown[] };
}

function Shell({
  title,
  columns,
  placeholder,
  state,
  doPreview,
  doApply,
  headers,
  summary,
  cells,
}: {
  title: string;
  columns: string;
  placeholder: string;
  state: ShellState;
  doPreview: (formData: FormData) => void;
  doApply: (formData: FormData) => void;
  headers: string[];
  summary: string;
  cells: string[][];
}) {
  const [paste, setPaste] = useState("");

  if (state.status === "applied" && state.result) {
    const r = state.result;
    return (
      <Card tone="ok">
        <h3 className="text-base font-semibold text-ok">{title} — loaded</h3>
        <ul className="mt-2 space-y-0.5 text-sm text-ink">
          {r.boxesCreated + r.boxesUpdated > 0 && (
            <li>
              {r.boxesCreated} box(es) created, {r.boxesUpdated} updated, {r.itemsPlaced}{" "}
              placement(s)
            </li>
          )}
          {r.allocationsCreated + r.allocationsUpdated > 0 && (
            <li>
              {r.allocationsCreated} allocation(s) created, {r.allocationsUpdated} updated
            </li>
          )}
          {/* Somebody physically counted those crates. Discarding that work
              silently is how the packing team finds out by accident. */}
          {r.packingReset > 0 && (
            <li className="text-warn">
              {r.packingReset} packed box(es) went back in the queue — their counts were taken
              against the old plan and need doing again
            </li>
          )}
        </ul>

        <Skipped rows={r.skipped} />

        <Button className="mt-4" size="sm" onClick={() => window.location.reload()}>
          Paste another
        </Button>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <form action={doPreview}>
        <Card>
          <h3 className="text-base font-semibold text-ink">{title}</h3>
          <p className="mt-1 text-sm text-ink-soft">
            Columns, in this order: <strong className="text-ink">{columns}</strong>. Copy the cells
            straight out of the sheet — a header row is recognised, and anything not ready yet is
            left out rather than stopping the paste.
          </p>

          <textarea
            name="paste"
            value={paste}
            onChange={(event) => setPaste(event.target.value)}
            rows={8}
            spellCheck={false}
            aria-label={`${title} paste`}
            className="mt-4 w-full rounded-control border border-line bg-surface p-3 font-mono text-sm text-ink"
            placeholder={placeholder}
          />

          {state.status === "error" && state.message && (
            <Notice className="mt-3">{state.message}</Notice>
          )}

          <div className="mt-4">
            <Submit label="Preview" busy="Reading…" />
          </div>
        </Card>
      </form>

      {state.status === "previewed" && state.plan && (
        <Card tone="brand">
          <h4 className="text-sm font-semibold text-ink">{summary}</h4>

          <Skipped rows={state.plan.skipped} />

          {state.plan.warnings.length > 0 && (
            <ul className="mt-3 space-y-1 text-sm text-warn">
              {state.plan.warnings.slice(0, 20).map((w) => (
                <li key={w}>{w}</li>
              ))}
              {state.plan.warnings.length > 20 && (
                <li>…and {state.plan.warnings.length - 20} more</li>
              )}
            </ul>
          )}

          <div className="mt-3 max-h-64 overflow-x-auto overflow-y-auto rounded-control border border-line bg-surface">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line">
                  {headers.map((h) => (
                    <th key={h} className="px-3 py-1.5 text-left text-xs font-medium text-ink-faint">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {cells.slice(0, 200).map((row, index) => (
                  <tr key={index} className="border-b border-line last:border-0">
                    {row.map((cell, cellIndex) => (
                      <td
                        key={cellIndex}
                        className="whitespace-nowrap px-3 py-1.5 text-ink-soft"
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {cells.length > 200 && (
              <p className="px-3 py-2 text-sm text-ink-faint">
                …and {cells.length - 200} more, which will also be written.
              </p>
            )}
          </div>

          <form action={doApply} className="mt-4">
            <input type="hidden" name="paste" value={state.paste ?? ""} />
            <Submit label={`Apply — write ${cells.length} row(s)`} busy="Writing…" block />
          </form>
        </Card>
      )}
    </div>
  );
}

/**
 * Why rows did not land.
 *
 * Shown whenever there are any, never hidden behind the success message: "40
 * loaded" is half the story, and the other half is what somebody has to go and
 * fix in the sheet.
 */
function Skipped({ rows }: { rows: SkippedRow[] }) {
  if (rows.length === 0) return null;

  return (
    <details className="mt-3">
      <summary className="cursor-pointer py-1 text-sm font-medium text-warn">
        {rows.length} row(s) not loaded — see why
      </summary>
      <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto text-sm text-ink-soft">
        {rows.slice(0, 100).map((row, index) => (
          <li key={`${row.lineNumber}-${index}`}>
            {row.lineNumber > 0 ? `Line ${row.lineNumber}: ` : ""}
            {row.reason}
          </li>
        ))}
        {rows.length > 100 && <li>…and {rows.length - 100} more</li>}
      </ul>
    </details>
  );
}

function Submit({ label, busy, block }: { label: string; busy: string; block?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending} block={block}>
      {pending ? busy : label}
    </Button>
  );
}
