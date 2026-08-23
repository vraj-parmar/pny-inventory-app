"use server";

import { revalidatePath } from "next/cache";

import { toResult } from "@/lib/errors";
import type { failLineSchema } from "@/lib/services/eod";
import { failLine, verifyLine } from "@/lib/services/eod";
import type { z } from "zod";

export type Result<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; message: string };

async function run<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (error) {
    const result = toResult<T>(error);
    return result.ok
      ? { ok: false, code: "INTERNAL", message: "Unknown error" }
      : { ok: false, code: result.code, message: result.message };
  }
}

export async function verifyLineAction(lineId: string): Promise<Result<null>> {
  return run(async () => {
    await verifyLine(lineId);
    revalidatePath("/eod");
    revalidatePath("/", "layout");
    return null;
  });
}

export async function failLineAction(
  input: z.infer<typeof failLineSchema>,
): Promise<Result<null>> {
  return run(async () => {
    await failLine(input);
    revalidatePath("/eod");
    revalidatePath("/", "layout");
    return null;
  });
}
