"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { toResult } from "@/lib/errors";
import {
  completeReceiving,
  createShipment,
  recordReceivedLine,
  setManifestLine,
} from "@/lib/services/shipments";

export interface ActionState {
  ok: boolean;
  message?: string;
  fields?: Record<string, string[]>;
}

function nullableInt(value: FormDataEntryValue | null): number | null {
  const text = typeof value === "string" ? value.trim() : "";
  if (text === "") return null;
  const parsed = Number.parseInt(text, 10);
  return Number.isNaN(parsed) ? null : parsed;
}

function toState(error: unknown): ActionState {
  if (error instanceof z.ZodError) {
    const fields: Record<string, string[]> = {};
    for (const issue of error.issues) {
      (fields[issue.path.join(".") || "form"] ??= []).push(issue.message);
    }
    return { ok: false, message: "Please fix the errors below.", fields };
  }
  const result = toResult(error);
  return result.ok
    ? { ok: false, message: "Unknown error" }
    : { ok: false, message: result.message, ...(result.fields ? { fields: result.fields } : {}) };
}

export async function createShipmentAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  let id: string;
  try {
    const shipment = await createShipment({
      reference: String(formData.get("reference") ?? ""),
      mode: formData.get("mode") as "CONTAINER" | "VEHICLE" | "AIR" | "HAND_CARRY",
      leg: formData.get("leg") as
        | "ARRIVE_LONDON"
        | "LONDON_TO_PARIS"
        | "ARRIVE_PARIS"
        | "OUTBOUND_FROM_PARIS",
    });
    id = shipment.id;
  } catch (error) {
    return toState(error);
  }

  revalidatePath("/transit");
  redirect(`/transit/${id}`);
}

export async function addManifestLineAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const shipmentId = String(formData.get("shipmentId") ?? "");
  try {
    await setManifestLine({
      shipmentId,
      itemId: String(formData.get("itemId") ?? ""),
      expectedQty: Number(formData.get("expectedQty") ?? 0),
    });
  } catch (error) {
    return toState(error);
  }

  revalidatePath(`/transit/${shipmentId}`);
  return { ok: true };
}

export async function recordLineAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const shipmentId = String(formData.get("shipmentId") ?? "");
  try {
    await recordReceivedLine({
      lineId: String(formData.get("lineId") ?? ""),
      receivedQty: Number(formData.get("receivedQty") ?? 0),
      discrepancyNote: String(formData.get("discrepancyNote") ?? ""),
      rack: nullableInt(formData.get("rack")),
      rowLetter: (String(formData.get("rowLetter") ?? "").trim() || null) as string | null,
      box: nullableInt(formData.get("box")),
    });
  } catch (error) {
    return toState(error);
  }

  revalidatePath(`/transit/${shipmentId}`);
  revalidatePath("/inventory");
  revalidatePath("/");
  return { ok: true, message: "Saved" };
}

export async function completeReceivingAction(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const shipmentId = String(formData.get("shipmentId") ?? "");
  try {
    await completeReceiving(shipmentId);
  } catch (error) {
    return toState(error);
  }

  revalidatePath(`/transit/${shipmentId}`);
  revalidatePath("/transit");
  revalidatePath("/inventory");
  revalidatePath("/");
  return { ok: true, message: "Received into the tent." };
}
