"use server";

import { revalidatePath } from "next/cache";

import { toResult } from "@/lib/errors";
import type { PersonDesk } from "@/lib/services/desk";
import { getPersonDesk } from "@/lib/services/desk";
import type { ShelvingList, SubmitReturnInput } from "@/lib/services/returns";
import {
  cancelReturn,
  completeReturn,
  getShelvingList,
  submitReturn,
} from "@/lib/services/returns";

/**
 * Return actions. Thin: they shape input and hand off to the service, which
 * owns permissions, scoping, locking, allocation and audit.
 */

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

export async function refreshHeldAction(sid: string): Promise<Result<PersonDesk | null>> {
  return run(() => getPersonDesk(sid));
}

export async function submitReturnAction(
  input: SubmitReturnInput,
): Promise<Result<ShelvingList>> {
  return run(async () => {
    const { returnId } = await submitReturn(input);
    const list = await getShelvingList(returnId);
    if (!list) throw new Error("Could not load the shelving list");
    revalidatePath("/", "layout");
    return list;
  });
}

export async function completeReturnAction(returnId: string): Promise<Result<null>> {
  return run(async () => {
    await completeReturn(returnId);
    revalidatePath("/", "layout");
    return null;
  });
}

export async function cancelReturnAction(
  returnId: string,
  reason: string,
): Promise<Result<null>> {
  return run(async () => {
    await cancelReturn(returnId, reason);
    revalidatePath("/", "layout");
    return null;
  });
}
