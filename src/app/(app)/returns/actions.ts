"use server";

import { toResult } from "@/lib/errors";
import { revealPhone } from "@/lib/services/people";

export type Result<T> =
  | { ok: true; data: T }
  | { ok: false; message: string };

/** The audited reveal, used from the chase list. */
export async function revealPhoneAction(
  sid: string,
): Promise<Result<{ phone: string }>> {
  try {
    return { ok: true, data: await revealPhone({ sid, context: "chasing an overdue return" }) };
  } catch (error) {
    const result = toResult<{ phone: string }>(error);
    return { ok: false, message: result.ok ? "Unknown error" : result.message };
  }
}
