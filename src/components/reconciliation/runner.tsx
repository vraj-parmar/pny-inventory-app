"use client";

import { useState, useTransition } from "react";

import type { RunResult } from "@/app/(app)/admin/reconciliation/actions";
import { runReconciliationAction } from "@/app/(app)/admin/reconciliation/actions";
// From the pure module, never the service — a runtime import from a service
// pulls Prisma into the browser bundle.
import { CHECK_DESCRIPTIONS } from "@/lib/reconciliation-checks";
import type { CheckId } from "@/lib/reconciliation-checks";

/**
 * Runs the checks and shows what they found.
 *
 * The result deliberately offers NO "fix it" button. A mismatch is evidence of
 * a bug; patching the number destroys the trace and leaves the cause in place
 * to do it again. The next step is always to read the detail and work out how
 * it got that way (docs/04-quantity-semantics.md).
 */
export function ReconciliationRunner() {
  const [result, setResult] = useState<RunResult | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <div>
      <button
        type="button"
        onClick={() =>
          startTransition(async () => {
            setResult(await runReconciliationAction());
          })
        }
        disabled={pending}
        className="flex min-h-12 w-full items-center justify-center rounded-[--radius-control] bg-brand px-5 text-base font-medium text-white disabled:opacity-60"
      >
        {pending ? "Checking…" : "Run the checks"}
      </button>

      {result && !result.ok && (
        <p
          role="alert"
          className="mt-4 rounded-[--radius-card] border border-danger/30 bg-danger-soft p-4 text-sm text-danger"
        >
          {result.message}
        </p>
      )}

      {result?.ok && <Report report={result.report} />}
    </div>
  );
}

function Report({ report }: { report: Extract<RunResult, { ok: true }>["report"] }) {
  const clean = report.mismatches.length === 0;

  return (
    <div className="mt-5 space-y-4">
      <section
        className={`rounded-[--radius-card] border p-4 ${
          clean
            ? "border-ok/30 bg-ok-soft"
            : "border-danger/30 bg-danger-soft"
        }`}
      >
        <h2 className={`text-sm font-semibold ${clean ? "text-ok" : "text-danger"}`}>
          {clean
            ? `Clean — all ${report.passed.length} checks passed`
            : `${report.mismatches.length} mismatch(es) across ${report.failed.length} check(s)`}
        </h2>
        <p className="mt-1 text-sm text-ink-soft">
          Ran in {report.durationMs.toLocaleString()}ms.
          {!clean &&
            " Nothing has been changed — these are reported so the cause can be found."}
        </p>
      </section>

      {report.mismatches.length > 0 && (
        <ul className="space-y-2">
          {report.mismatches.map((mismatch, index) => (
            <li
              key={`${mismatch.check}-${mismatch.entity}-${index}`}
              className="rounded-[--radius-card] border border-danger/30 bg-surface p-4"
            >
              <p className="text-sm font-semibold text-danger">
                {mismatch.check} · {CHECK_DESCRIPTIONS[mismatch.check]}
              </p>
              <p className="mt-1 text-sm text-ink">{mismatch.detail}</p>
              <p className="mt-1 font-mono text-xs text-ink-soft">{mismatch.entity}</p>
              {mismatch.expected !== null && (
                <p className="tabular mt-1 text-sm text-ink-soft">
                  Expected {mismatch.expected}, found {mismatch.actual}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}

      <section className="rounded-[--radius-card] border border-line bg-surface p-4">
        <h3 className="text-sm font-semibold text-ink">Checks</h3>
        <ul className="mt-2 space-y-1.5">
          {(Object.keys(CHECK_DESCRIPTIONS) as CheckId[]).map((check) => {
            const failed = report.failed.includes(check);
            return (
              <li key={check} className="flex gap-2 text-sm">
                <span
                  className={`font-mono font-semibold ${
                    failed ? "text-danger" : "text-ok"
                  }`}
                >
                  {failed ? "✗" : "✓"} {check}
                </span>
                <span className="text-ink-soft">{CHECK_DESCRIPTIONS[check]}</span>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
