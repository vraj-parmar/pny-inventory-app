"use server";

import { revalidatePath } from "next/cache";

import type { EodFailReason } from "@/generated/prisma/client";
import { toResult } from "@/lib/errors";
import { failLine, verifyLine } from "@/lib/services/eod";

export interface EodResult {
  ok: boolean;
  message?: string;
}

async function run(fn: () => Promise<void>): Promise<EodResult> {
  try {
    await fn();
    revalidatePath("/eod");
    revalidatePath("/inventory");
    revalidatePath("/returns");
    revalidatePath("/");
    return { ok: true };
  } catch (error) {
    const result = toResult(error);
    return {
      ok: false,
      message: result.ok ? "Unknown error" : result.message,
    };
  }
}

export async function verifyLineAction(lineId: string): Promise<EodResult> {
  return run(() => verifyLine(lineId));
}

export async function failLineAction(
  lineId: string,
  reason: EodFailReason,
  note: string,
): Promise<EodResult> {
  return run(() => failLine({ lineId, reason, ...(note ? { note } : {}) }));
}
