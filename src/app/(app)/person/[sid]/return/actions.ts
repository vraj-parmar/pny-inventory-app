"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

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

/**
 * Finishing and cancelling navigate FROM THE SERVER, with redirect(), in the
 * same response as the revalidated data.
 *
 * They used to return, and the screen then called router.push(). On a slow
 * machine the action's own refresh of the current page could land after that
 * push and cancel it, leaving the volunteer on a finished list (seen in CI).
 * redirect() makes the navigation part of the action's response, so nothing
 * can overtake it. It throws, so it must sit outside run(), which catches.
 */
export async function completeReturnAction(returnId: string): Promise<Result<null>> {
  const result = await run(async () => {
    await completeReturn(returnId);
    revalidatePath("/", "layout");
    return null;
  });
  if (result.ok) redirect("/");
  return result;
}

export async function cancelReturnAction(
  returnId: string,
  reason: string,
  sid: string,
): Promise<Result<null>> {
  const result = await run(async () => {
    await cancelReturn(returnId, reason);
    revalidatePath("/", "layout");
    return null;
  });
  // Back to the person. `sid` only builds the destination.
  if (result.ok) redirect(`/person/${encodeURIComponent(sid)}`);
  return result;
}
