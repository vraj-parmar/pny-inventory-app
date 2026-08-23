"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { toResult } from "@/lib/errors";
import { notifyPerson } from "@/lib/services/notify";
import { createTemporaryPerson, retirePerson } from "@/lib/services/people";

/**
 * Issuing and retiring temporary people.
 *
 * Thin: the service owns the capability check, the mandatory contact details
 * and the audit row. This shapes form input and, on success, tries to email the
 * person their SID.
 */

export type IssueResult =
  | { ok: true; sid: string; fullName: string; emailed: boolean }
  | { ok: false; message: string; fields?: Record<string, string[]> };

function fieldErrors(error: unknown): Record<string, string[]> | undefined {
  if (error instanceof z.ZodError) {
    const fields: Record<string, string[]> = {};
    for (const issue of error.issues) {
      const key = issue.path.join(".") || "form";
      (fields[key] ??= []).push(issue.message);
    }
    return fields;
  }
  return undefined;
}

export async function issueTemporarySidAction(
  _prev: IssueResult | null,
  formData: FormData,
): Promise<IssueResult> {
  let issued: { sid: string; fullName: string };

  try {
    issued = await createTemporaryPerson({
      firstName: String(formData.get("firstName") ?? ""),
      surname: String(formData.get("surname") ?? ""),
      gender: formData.get("gender") === "LADIES" ? "LADIES" : "GENTS",
      phone: String(formData.get("phone") ?? ""),
      country: String(formData.get("country") ?? ""),
    });
  } catch (error) {
    const fields = fieldErrors(error);
    if (fields) return { ok: false, message: "Please fix the errors below.", fields };

    const result = toResult(error);
    return { ok: false, message: result.ok ? "Could not issue a SID." : result.message };
  }

  /**
   * The email is a SECOND copy, not the delivery mechanism.
   *
   * It is attempted after the person exists, never inside the transaction, and
   * a failure changes nothing — the SID is on screen for the admin to read out,
   * which is how the person actually learns it. When SMTP is unconfigured this
   * returns "skipped" and the flow is unaffected.
   */
  const outcome = await notifyPerson({
    sid: issued.sid,
    kind: "TEMPORARY_SID_ISSUED",
    subject: `Your collection ID for the Paris Community Festival: ${issued.sid}`,
    text: [
      `Hello ${issued.fullName},`,
      "",
      "You have been given a temporary collection ID for the Paris Community",
      "Festival props and costumes desk.",
      "",
      `    Your ID:  ${issued.sid}`,
      "",
      "Please quote it whenever you collect or return anything. Keep this",
      "email, or write the ID down — the desk cannot look you up without it.",
      "",
      "If you already have a member ID, mention it at the desk so the two",
      "records can be matched up.",
    ].join("\n"),
  });

  revalidatePath("/admin/temporary");
  revalidatePath("/admin/people");

  return {
    ok: true,
    sid: issued.sid,
    fullName: issued.fullName,
    emailed: outcome === "sent",
  };
}

export type RetireResult = { ok: boolean; message: string };

export async function retireTemporaryAction(
  _prev: RetireResult | null,
  formData: FormData,
): Promise<RetireResult> {
  try {
    await retirePerson({
      sid: String(formData.get("sid") ?? ""),
      // Retiring keeps its own free-text reason. Unlike issuing, it is not done
      // under queue pressure — it is a deliberate reconciliation, and the note
      // is usually "matched to SID 1234", which nothing else records.
      reason: String(formData.get("reason") ?? ""),
    });
  } catch (error) {
    const result = toResult(error);
    return { ok: false, message: result.ok ? "Could not retire them." : result.message };
  }

  revalidatePath("/admin/temporary");
  revalidatePath("/admin/people");
  return { ok: true, message: "Retired." };
}
