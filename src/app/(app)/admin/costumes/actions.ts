"use server";

import { revalidatePath } from "next/cache";

import { toResult } from "@/lib/errors";
import { planCostumeImport, type CostumeImportPlan } from "@/lib/import/costumes";
import { applyCostumeImport } from "@/lib/services/costume-import";

/**
 * Preview and apply run the SAME planner, so what the screen shows is exactly
 * what gets written. Preview touches no database at all.
 */

export type PasteState =
  | { status: "idle" }
  | { status: "previewed"; paste: string; plan: CostumeImportPlan }
  | { status: "applied"; message: string }
  | { status: "error"; message: string; paste: string };

export async function previewAction(_prev: PasteState, formData: FormData): Promise<PasteState> {
  const paste = String(formData.get("paste") ?? "");
  if (paste.trim() === "") {
    return { status: "error", message: "Paste the four columns first: Bag, ID, Item, Quantity.", paste };
  }

  const plan = planCostumeImport(paste);
  if (plan.rows.length === 0) {
    return {
      status: "error",
      message: `Nothing usable in that paste — ${plan.skipped.length} row(s) had no ID, no bag, or no quantity. Check the columns are Bag, ID, Item, Quantity in that order.`,
      paste,
    };
  }
  return { status: "previewed", paste, plan };
}

export async function applyAction(_prev: PasteState, formData: FormData): Promise<PasteState> {
  const paste = String(formData.get("paste") ?? "");
  try {
    const result = await applyCostumeImport(paste);
    revalidatePath("/admin/costumes");
    revalidatePath("/inventory");
    return {
      status: "applied",
      message: `${result.itemsCreated} costume(s) added, ${result.itemsUpdated} updated, across ${result.bagsCreated} new bag(s). ${result.placements} bag placement(s) recorded.`,
    };
  } catch (error) {
    const result = toResult(error);
    return {
      status: "error",
      message: result.ok ? "Could not apply that paste." : result.message,
      paste,
    };
  }
}
