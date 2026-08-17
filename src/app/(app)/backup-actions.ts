"use server";

import { revalidatePath } from "next/cache";

import { toResult } from "@/lib/errors";
import { runBackupNow } from "@/lib/services/backup";

export type BackupRunResult =
  | { ok: true; tabs: number; rows: number; durationMs: number }
  | { ok: false; message: string };

/**
 * Runs the Sheet mirror on demand.
 *
 * Thin: `runBackupNow` owns the capability check and the audit row. This exists
 * only to shape the result for a button and to refresh the freshness readout
 * the dashboard shows beside it.
 */
export async function runBackupAction(): Promise<BackupRunResult> {
  try {
    const result = await runBackupNow();
    revalidatePath("/");

    return {
      ok: true,
      tabs: result.tabs.length,
      rows: result.tabs.reduce((sum, tab) => sum + tab.rows, 0),
      durationMs: result.durationMs,
    };
  } catch (error) {
    const outcome = toResult(error);
    return {
      ok: false,
      message: outcome.ok ? "The backup failed." : outcome.message,
    };
  }
}
