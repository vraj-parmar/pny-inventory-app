"use server";

import { revalidatePath } from "next/cache";

import { toResult } from "@/lib/errors";
import type { BoxAllocationPlan, CostumeAllocationPlan } from "@/lib/import/allocations";
import {
  applyBoxAllocations,
  applyCostumeAllocations,
  previewBoxAllocations,
  previewCostumeAllocations,
  type ApplyAllocationsResult,
} from "@/lib/services/allocations";

/**
 * Paste, preview, apply.
 *
 * Preview touches NO database and runs the same planner the apply does, so what
 * a reviewer approves is exactly what gets written. The preview is not
 * decoration: the source sheets are live working documents where most rows are
 * unfinished, so the number that matters is how many were SKIPPED and why.
 */

export type PasteState<TPlan> =
  | { status: "idle" }
  | { status: "previewed"; paste: string; plan: TPlan }
  | { status: "applied"; result: ApplyAllocationsResult }
  | { status: "error"; message: string; paste: string };

export type BoxPasteState = PasteState<BoxAllocationPlan>;
export type CostumePasteState = PasteState<CostumeAllocationPlan>;

export async function previewBoxesAction(
  _prev: BoxPasteState,
  formData: FormData,
): Promise<BoxPasteState> {
  const paste = String(formData.get("paste") ?? "");
  if (paste.trim() === "") {
    return {
      status: "error",
      message: "Paste the six columns first: Event, Box, Lead SID, Group, Item code, Quantity.",
      paste,
    };
  }

  const plan = previewBoxAllocations(paste);
  if (plan.rows.length === 0) {
    return {
      status: "error",
      message: `Nothing usable — ${plan.skipped.length} row(s) had no box, event, SID, code or quantity.`,
      paste,
    };
  }
  return { status: "previewed", paste, plan };
}

export async function applyBoxesAction(
  _prev: BoxPasteState,
  formData: FormData,
): Promise<BoxPasteState> {
  const paste = String(formData.get("paste") ?? "");
  try {
    const result = await applyBoxAllocations(paste);
    revalidatePath("/", "layout");
    return { status: "applied", result };
  } catch (error) {
    const asResult = toResult(error);
    return {
      status: "error",
      message: asResult.ok ? "Could not apply that paste." : asResult.message,
      paste,
    };
  }
}

export async function previewCostumesAction(
  _prev: CostumePasteState,
  formData: FormData,
): Promise<CostumePasteState> {
  const paste = String(formData.get("paste") ?? "");
  if (paste.trim() === "") {
    return {
      status: "error",
      message: "Paste the three columns first: Event, SID, Costume code.",
      paste,
    };
  }

  const plan = previewCostumeAllocations(paste);
  if (plan.rows.length === 0) {
    return {
      status: "error",
      message: `Nothing usable — ${plan.skipped.length} row(s) had no event, SID or code.`,
      paste,
    };
  }
  return { status: "previewed", paste, plan };
}

export async function applyCostumesAction(
  _prev: CostumePasteState,
  formData: FormData,
): Promise<CostumePasteState> {
  const paste = String(formData.get("paste") ?? "");
  try {
    const result = await applyCostumeAllocations(paste);
    revalidatePath("/", "layout");
    return { status: "applied", result };
  } catch (error) {
    const asResult = toResult(error);
    return {
      status: "error",
      message: asResult.ok ? "Could not apply that paste." : asResult.message,
      paste,
    };
  }
}
