"use server";

import { revalidatePath } from "next/cache";

import { toResult } from "@/lib/errors";
import type { CataloguePlan, DirectoryPlan } from "@/lib/services/import";
import {
  applyCatalogueImport,
  applyDirectoryImport,
  previewCatalogueImport,
  previewDirectoryImport,
} from "@/lib/services/import";

export type ImportKind = "directory" | "catalogue";

export interface PreviewState {
  status: "idle" | "previewed" | "applied" | "error";
  message?: string;
  fileName?: string;
  plan?: DirectoryPlan | CataloguePlan;
  applied?: { created: number; updated: number; unchanged: number };
}

function fileFrom(formData: FormData): File {
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) {
    throw new Error("Choose a file first.");
  }
  return file;
}

function errorState(error: unknown): PreviewState {
  const result = toResult(error);
  return {
    status: "error",
    message: result.ok
      ? "Unknown error"
      : error instanceof Error && result.code === "INTERNAL"
        ? error.message
        : result.message,
  };
}

export async function previewImportAction(
  _prev: PreviewState,
  formData: FormData,
): Promise<PreviewState> {
  try {
    const file = fileFrom(formData);
    const kind = formData.get("kind") as ImportKind;

    const plan =
      kind === "directory"
        ? await previewDirectoryImport(file)
        : await previewCatalogueImport(file);

    return { status: "previewed", fileName: file.name, plan };
  } catch (error) {
    return errorState(error);
  }
}

export async function applyImportAction(
  _prev: PreviewState,
  formData: FormData,
): Promise<PreviewState> {
  try {
    const file = fileFrom(formData);
    const kind = formData.get("kind") as ImportKind;

    const applied =
      kind === "directory"
        ? await applyDirectoryImport(file, file.name)
        : await applyCatalogueImport(file, file.name);

    revalidatePath("/");
    revalidatePath("/inventory");
    revalidatePath("/admin/people");

    return {
      status: "applied",
      fileName: file.name,
      applied,
      message: `Imported ${applied.created} new and updated ${applied.updated}.`,
    };
  } catch (error) {
    return errorState(error);
  }
}
