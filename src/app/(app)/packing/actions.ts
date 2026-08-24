"use server";

import { revalidatePath } from "next/cache";

import { toResult } from "@/lib/errors";
import { markPacked, setPackedQty, unpackBox, type PackingLine } from "@/lib/services/packing";

export type Result<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; message: string };

async function run<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (error) {
    const result = toResult<T>(error);
    return result.ok
      ? { ok: false, code: "INTERNAL", message: "Unknown error" }
      : { ok: false, code: result.code, message: result.message };
  }
}

/**
 * Record one line's count.
 *
 * Deliberately does NOT revalidate. This fires on every count in a store room
 * on tent wifi, and re-rendering the page under the packer's thumb between one
 * shelf and the next would fight the person using it. The screen already holds
 * the number it just sent; the server is the one that needed telling.
 */
export async function setPackedQtyAction(
  boxItemId: string,
  packedQty: number | null,
): Promise<Result<PackingLine>> {
  return run(() => setPackedQty({ boxItemId, packedQty }));
}

/**
 * The transitions DO revalidate: what a box hands over has just changed, and
 * the desk, the queue and this page must all agree about it immediately.
 */
export async function markPackedAction(boxId: string): Promise<Result<null>> {
  return run(async () => {
    await markPacked(boxId);
    revalidatePath("/packing");
    revalidatePath(`/packing/${boxId}`);
    revalidatePath("/", "layout");
    return null;
  });
}

export async function unpackBoxAction(boxId: string): Promise<Result<null>> {
  return run(async () => {
    await unpackBox(boxId);
    revalidatePath("/packing");
    revalidatePath(`/packing/${boxId}`);
    revalidatePath("/", "layout");
    return null;
  });
}
