"use server";

import { toResult } from "@/lib/errors";
import { revealPhone } from "@/lib/services/people";

/**
 * The audited reveal, shared by every screen that offers one.
 *
 * The CALLER PICKS A KEY; THE SERVER OWNS THE WORDING. The audit log says why a
 * number was looked at, and that reason must not be a free-text string the
 * browser supplies — an attacker choosing their own justification is not an
 * audit trail (docs/spec/13-audit-and-privacy.md).
 */

const CONTEXTS = {
  overdue: "chasing an overdue return",
  directory: "browsing the directory",
} as const;

export type RevealContext = keyof typeof CONTEXTS;

export type Result<T> = { ok: true; data: T } | { ok: false; message: string };

export async function revealPhoneAction(
  sid: string,
  context: RevealContext,
): Promise<Result<{ phone: string }>> {
  // An unrecognised key is not "no context" — it is a caller doing something
  // unexpected, and the least it gets is an honest label in the log.
  const reason = CONTEXTS[context] ?? "an unrecognised screen";

  try {
    return { ok: true, data: await revealPhone({ sid, context: reason }) };
  } catch (error) {
    const result = toResult<{ phone: string }>(error);
    return { ok: false, message: result.ok ? "Unknown error" : result.message };
  }
}
