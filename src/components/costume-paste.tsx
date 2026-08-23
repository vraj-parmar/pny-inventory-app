"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";

import type { PasteState } from "@/app/(app)/admin/costumes/actions";
import { applyAction, previewAction } from "@/app/(app)/admin/costumes/actions";
import { Button } from "@/components/ui/button";
import { Card, Notice } from "@/components/ui/card";
import { Textarea } from "@/components/ui/input";

/**
 * Loading the costume inventory by pasting from the spreadsheet.
 *
 * Paste, then preview, then apply — and the preview is not decoration. The
 * source sheet is a live working document where most rows are unfinished, so
 * the number that matters is how many rows were SKIPPED and why. An admin has
 * to be able to see "40 loaded, 108 not ready yet" and judge whether that is
 * the file they meant to paste.
 */

const IDLE: PasteState = { status: "idle" };

export function CostumePaste() {
  const [preview, doPreview] = useActionState(previewAction, IDLE);
  const [applied, doApply] = useActionState(applyAction, IDLE);
  const [paste, setPaste] = useState("");

  const state = applied.status !== "idle" ? applied : preview;

  if (state.status === "applied") {
    return (
      <Card tone="ok">
        <h2 className="text-sm font-semibold text-ok">Costume inventory loaded</h2>
        <p className="mt-2 text-sm text-ink">{state.message}</p>
        <Button
          className="mt-4"
          size="sm"
          onClick={() => {
            setPaste("");
            window.location.reload();
          }}
        >
          Paste another
        </Button>
      </Card>
    );
  }

  const plan = state.status === "previewed" ? state.plan : null;

  return (
    <div className="space-y-4">
      <form action={doPreview}>
        <Card>
          <h2 className="text-base font-semibold text-ink">Paste the costume inventory</h2>
          <p className="mt-1 text-sm text-ink-soft">
            Four columns from the sheet, in this order:{" "}
            <strong className="text-ink">Bag · ID · Item · Quantity</strong>. Copy
            the cells straight out of Google Sheets — everything else in the
            sheet is ignored.
          </p>

          <Textarea
            name="paste"
            value={paste}
            onChange={(event) => setPaste(event.target.value)}
            rows={10}
            className="mt-4 font-mono text-sm"
            placeholder={"1\t1A1\tPlain Bib - Yellow\t4\n7A\t1A3\tGold Outfit Full Set\t4"}
          />

          {state.status === "error" && <Notice className="mt-3">{state.message}</Notice>}

          <div className="mt-4">
            <PreviewButton />
          </div>
        </Card>
      </form>

      {plan && (
        <Card tone="brand">
          <h2 className="text-sm font-semibold text-ink">
            {plan.rows.length} row(s) ready — {plan.items} costume(s) across {plan.bags} bag(s),{" "}
            {plan.totalUnits} items in total
          </h2>

          {plan.skipped.length > 0 && (
            <details className="mt-3">
              <summary className="cursor-pointer text-sm font-medium text-warn">
                {plan.skipped.length} row(s) skipped — not ready in the sheet yet
              </summary>
              <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-sm text-ink-soft">
                {plan.skipped.slice(0, 60).map((s) => (
                  <li key={s.lineNumber}>
                    Line {s.lineNumber}: {s.reason}
                  </li>
                ))}
                {plan.skipped.length > 60 && <li>…and {plan.skipped.length - 60} more</li>}
              </ul>
            </details>
          )}

          {plan.warnings.length > 0 && (
            <ul className="mt-3 space-y-1 text-sm text-warn">
              {plan.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}

          <div className="mt-4 max-h-56 overflow-y-auto rounded-control border border-line bg-surface">
            <table className="w-full text-sm">
              <tbody>
                {plan.rows.slice(0, 100).map((r) => (
                  <tr key={`${r.bag}-${r.code}`} className="border-b border-line last:border-0">
                    <td className="tabular px-3 py-1.5 font-mono text-ink-soft">Bag {r.bag}</td>
                    <td className="tabular px-3 py-1.5 font-mono text-brand">{r.code}</td>
                    <td className="px-3 py-1.5 text-ink">{r.name}</td>
                    <td className="tabular px-3 py-1.5 text-right font-medium text-ink">×{r.qty}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <form action={doApply} className="mt-4">
            <input type="hidden" name="paste" value={state.status === "previewed" ? state.paste : ""} />
            <ApplyButton count={plan.rows.length} />
          </form>
        </Card>
      )}
    </div>
  );
}

function PreviewButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending}>
      {pending ? "Reading…" : "Preview"}
    </Button>
  );
}

function ApplyButton({ count }: { count: number }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending} block>
      {pending ? "Loading…" : `Apply — load ${count} row(s)`}
    </Button>
  );
}
