"use server";

import { revalidatePath } from "next/cache";

import { toResult } from "@/lib/errors";
import type { ReconciliationReport } from "@/lib/services/reconciliation";
import { runReconciliation } from "@/lib/services/reconciliation";

export type RunResult =
  | { ok: true; report: ReconciliationReport }
  | { ok: false; message: string };

export async function runReconciliationAction(): Promise<RunResult> {
  try {
    const report = await runReconciliation();
    // The dashboard's critical count comes from the same data.
    revalidatePath("/");
    return { ok: true, report };
  } catch (error) {
    const result = toResult(error);
    return { ok: false, message: result.ok ? "Reconciliation failed." : result.message };
  }
}
