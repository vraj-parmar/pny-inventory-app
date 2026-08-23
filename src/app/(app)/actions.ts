"use server";

import { toResult } from "@/lib/errors";
import type { PersonSummary } from "@/lib/services/people";
import { lookupBySid } from "@/lib/services/people";

/**
 * Desk actions shared by the front door.
 *
 * Thin: they shape input and hand off to the service, which owns permissions,
 * gender scoping, transactions and audit. Nothing here decides anything.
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

/**
 * Resolve a SID before navigating anywhere.
 *
 * A person outside the caller's gender scope and a person who does not exist
 * must be indistinguishable — "exists but not yours" leaks which list somebody
 * is on. `lookupBySid` already enforces that; this must not add anything that
 * tells the two apart, including a different error path.
 */
export async function findPersonAction(sid: string): Promise<Result<PersonSummary>> {
  return run(() => lookupBySid(sid));
}
