"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { toResult } from "@/lib/errors";
import {
  createGroup,
  setAllocation,
  setGroupPacked,
  setLead,
  setPacked,
  updateGroup,
} from "@/lib/services/groups";

/**
 * Server actions for group planning.
 *
 * Thin by design: the service owns permissions, scoping, validation and audit.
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

function refresh(groupId?: string): void {
  revalidatePath("/groups");
  if (groupId) revalidatePath(`/groups/${groupId}`);
}

function optional(value: FormDataEntryValue | null): string | undefined {
  const text = typeof value === "string" ? value.trim() : "";
  return text === "" ? undefined : text;
}

export async function createGroupAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  let id: string;

  try {
    const notes = optional(formData.get("notes"));
    const gender = formData.get("gender") === "LADIES" ? "LADIES" : "GENTS";

    const group = await createGroup({
      name: String(formData.get("name") ?? ""),
      leadSid: String(formData.get("leadSid") ?? ""),
      gender,
      ...(notes ? { notes } : {}),
    });
    id = group.id;
  } catch (error) {
    return failure(error);
  }

  refresh();
  redirect(`/groups/${id}`);
}

export async function updateGroupAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const id = String(formData.get("id") ?? "");

  try {
    const notes = optional(formData.get("notes"));
    await updateGroup({
      id,
      name: String(formData.get("name") ?? ""),
      ...(notes ? { notes } : {}),
    });
  } catch (error) {
    return failure(error);
  }

  refresh(id);
  return { ok: true, message: "Saved." };
}

export async function setLeadAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const groupId = String(formData.get("groupId") ?? "");

  try {
    await setLead({ groupId, leadSid: String(formData.get("leadSid") ?? "") });
  } catch (error) {
    return failure(error);
  }

  refresh(groupId);
  return { ok: true, message: "Lead changed." };
}

export async function setAllocationAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const groupId = String(formData.get("groupId") ?? "");
  const qty = Number.parseInt(String(formData.get("plannedQty") ?? ""), 10);

  try {
    await setAllocation({
      groupId,
      itemId: String(formData.get("itemId") ?? ""),
      plannedQty: Number.isNaN(qty) ? 0 : qty,
    });
  } catch (error) {
    return failure(error);
  }

  refresh(groupId);
  return { ok: true, message: qty === 0 ? "Removed." : "Saved." };
}

export async function setPackedAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const groupId = String(formData.get("groupId") ?? "");
  const raw = String(formData.get("packedQty") ?? "").trim();
  const qty = raw === "" ? null : Number.parseInt(raw, 10);

  try {
    await setPacked({
      groupId,
      itemId: String(formData.get("itemId") ?? ""),
      packedQty: qty === null || Number.isNaN(qty) ? null : qty,
    });
  } catch (error) {
    return failure(error);
  }

  refresh(groupId);
  return { ok: true, message: "Saved." };
}

export async function setGroupPackedAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const groupId = String(formData.get("groupId") ?? "");
  const isPacked = formData.get("isPacked") === "true";

  try {
    await setGroupPacked(groupId, isPacked);
  } catch (error) {
    return failure(error);
  }

  refresh(groupId);
  return {
    ok: true,
    message: isPacked ? "Marked packed." : "Reopened for packing.",
  };
}
