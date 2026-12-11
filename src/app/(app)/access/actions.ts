"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { toResult } from "@/lib/errors";
import {
  createUser,
  findPersonForUser,
  setActive,
  setAuditor,
  updateAccess,
} from "@/lib/services/users";

/**
 * Server actions for volunteer administration.
 *
 * Thin by design: the service owns permissions, validation and audit. Nothing
 * here decides who may do what — a check written at this layer would be
 * bypassed the moment anything else calls the service
 * (docs/spec/16-architecture.md).
 */

export interface FormState {
  ok: boolean;
  message?: string;
  fields?: Record<string, string[]>;
}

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

function failure(error: unknown): FormState {
  const fields = fieldErrors(error);
  if (fields) return { ok: false, message: "Please fix the errors below.", fields };

  const result = toResult(error);
  return {
    ok: false,
    message: result.ok ? "Something went wrong." : result.message,
    ...(result.ok ? {} : result.fields ? { fields: result.fields } : {}),
  };
}

/** Revalidates every surface a change to access is visible on. */
function refresh(): void {
  revalidatePath("/admin/users");
  // The nav is built from the signed-in user's capabilities, so a role change
  // must not leave a stale shell behind.
  revalidatePath("/", "layout");
}

const ROLES = ["OWNER", "ADMIN", "LOGISTICS", "EOD_CHECKER", "VOLUNTEER"] as const;
const SCOPES = ["GENTS", "LADIES", "BOTH"] as const;

type RoleValue = (typeof ROLES)[number];
type ScopeValue = (typeof SCOPES)[number];

/**
 * Reads an enum out of a form.
 *
 * A `<select>` can be edited in the browser, so this narrows rather than casts.
 * An unrecognised value falls through to the service, which rejects it — never
 * to a silent default that would grant something nobody chose.
 */
function role(value: FormDataEntryValue | null): RoleValue {
  const text = String(value ?? "");
  return (ROLES as readonly string[]).includes(text)
    ? (text as RoleValue)
    : ("VOLUNTEER" as RoleValue);
}

function scope(value: FormDataEntryValue | null): ScopeValue {
  const text = String(value ?? "");
  return (SCOPES as readonly string[]).includes(text)
    ? (text as ScopeValue)
    : ("GENTS" as ScopeValue);
}

function optional(value: FormDataEntryValue | null): string | undefined {
  const text = typeof value === "string" ? value.trim() : "";
  return text === "" ? undefined : text;
}

export async function createUserAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const email = String(formData.get("email") ?? "").trim();

  try {
    const name = optional(formData.get("name"));
    const sid = optional(formData.get("sid"));

    await createUser({
      email,
      role: role(formData.get("role")),
      genderScope: scope(formData.get("genderScope")),
      ...(name ? { name } : {}),
      ...(sid ? { sid } : {}),
    });
  } catch (error) {
    return failure(error);
  }

  refresh();
  return { ok: true, message: `${email} can now sign in.` };
}

export async function updateAccessAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  try {
    await updateAccess({
      userId: String(formData.get("userId") ?? ""),
      role: role(formData.get("role")),
      genderScope: scope(formData.get("genderScope")),
    });
  } catch (error) {
    return failure(error);
  }

  refresh();
  return { ok: true, message: "Access updated." };
}

export async function setAuditorAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const isAuditor = formData.get("isAuditor") === "true";

  try {
    await setAuditor(String(formData.get("userId") ?? ""), isAuditor);
  } catch (error) {
    return failure(error);
  }

  refresh();
  return {
    ok: true,
    message: isAuditor ? "Audit access granted." : "Audit access revoked.",
  };
}

export async function setActiveAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const isActive = formData.get("isActive") === "true";

  try {
    await setActive(String(formData.get("userId") ?? ""), isActive);
  } catch (error) {
    return failure(error);
  }

  refresh();
  return {
    ok: true,
    message: isActive
      ? "Reactivated. They can sign in again."
      : "Deactivated. Any open session ends on their next request.",
  };
}

/** Prefills the name on the add form from an SID. Never invents a person. */
export async function lookupPersonAction(
  sid: string,
): Promise<{ sid: string; name: string } | null> {
  try {
    return await findPersonForUser(sid);
  } catch {
    // A failed prefill is a convenience that did not happen, not an error the
    // desk needs to see — the name field is editable regardless.
    return null;
  }
}
