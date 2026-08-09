"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { toResult } from "@/lib/errors";
import { createItem, updateItem } from "@/lib/services/items";

/**
 * Server actions for the item forms.
 *
 * Thin by design: they shape form input and hand off to the service, which owns
 * permissions, validation, transactions and audit (docs/16-architecture.md).
 */

export interface FormState {
  ok: boolean;
  message?: string;
  fields?: Record<string, string[]>;
}

/** Empty strings from an untouched input mean "not provided", not "clear it". */
function optional(value: FormDataEntryValue | null): string | undefined {
  const text = typeof value === "string" ? value.trim() : "";
  return text === "" ? undefined : text;
}

/** A blank number field means "clear it" — distinct from "leave unchanged". */
function nullableInt(value: FormDataEntryValue | null): number | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (text === "") return null;
  const parsed = Number.parseInt(text, 10);
  return Number.isNaN(parsed) ? null : parsed;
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

export async function createItemAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  let itemId: string;

  try {
    const item = await createItem({
      type: formData.get("type") as "PROP" | "COSTUME",
      name: String(formData.get("name") ?? ""),
      category: optional(formData.get("category")),
      description: optional(formData.get("description")),
      totalQty: Number(formData.get("totalQty") ?? 0),
      origin: formData.get("origin") as
        | "INDIA"
        | "USA"
        | "LONDON"
        | "PARIS",
      rack: nullableInt(formData.get("rack")),
      rowLetter: optional(formData.get("rowLetter")) ?? null,
      box: nullableInt(formData.get("box")),
    });
    itemId = item.id;
  } catch (error) {
    const fields = fieldErrors(error);
    if (fields) return { ok: false, message: "Please fix the errors below.", fields };
    const result = toResult(error);
    return {
      ok: false,
      message: result.ok ? "Unknown error" : result.message,
      ...(result.ok ? {} : result.fields ? { fields: result.fields } : {}),
    };
  }

  revalidatePath("/inventory");
  revalidatePath("/");
  redirect(`/inventory/${itemId}`);
}

export async function updateItemAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const id = String(formData.get("id") ?? "");

  try {
    await updateItem({
      id,
      name: String(formData.get("name") ?? ""),
      category: optional(formData.get("category")),
      description: optional(formData.get("description")),
      totalQty: Number(formData.get("totalQty") ?? 0),
      origin: formData.get("origin") as
        | "INDIA"
        | "USA"
        | "LONDON"
        | "PARIS",
      rack: nullableInt(formData.get("rack")),
      rowLetter: optional(formData.get("rowLetter")) ?? null,
      box: nullableInt(formData.get("box")),
    });
  } catch (error) {
    const fields = fieldErrors(error);
    if (fields) return { ok: false, message: "Please fix the errors below.", fields };
    const result = toResult(error);
    return {
      ok: false,
      message: result.ok ? "Unknown error" : result.message,
      ...(result.ok ? {} : result.fields ? { fields: result.fields } : {}),
    };
  }

  revalidatePath("/inventory");
  revalidatePath(`/inventory/${id}`);
  revalidatePath("/");
  redirect(`/inventory/${id}`);
}
