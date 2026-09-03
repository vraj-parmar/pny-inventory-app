"use server";

import { revalidatePath } from "next/cache";

import { toResult } from "@/lib/errors";
import { createBox, deleteBox, setBoxContent, updateBox } from "@/lib/services/boxes";
import {
  allocateCostume,
  changeCostumeAllocation,
  removeCostumeAllocation,
} from "@/lib/services/costumes";
import { updateItem } from "@/lib/services/items";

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
 * Allocation changes revalidate widely, and they have to.
 *
 * Moving a box changes what TWO people see at the desk, what the packing queue
 * holds and what the counts on the hub say. A stale desk showing a box that has
 * been reassigned is somebody being handed the wrong crate.
 */
function revalidateAllocations() {
  revalidatePath("/setup", "layout");
  revalidatePath("/packing", "layout");
  revalidatePath("/person", "layout");
  revalidatePath("/", "layout");
}

export async function createBoxAction(input: {
  eventId: string;
  label: string;
  leadSid: string;
  groupName?: string;
}): Promise<Result<{ boxId: string }>> {
  return run(async () => {
    const created = await createBox(input);
    revalidateAllocations();
    return created;
  });
}

export async function updateBoxAction(input: {
  boxId: string;
  label: string;
  leadSid: string;
  groupName?: string;
}): Promise<Result<null>> {
  return run(async () => {
    await updateBox(input);
    revalidateAllocations();
    return null;
  });
}

export async function setBoxContentAction(input: {
  boxId: string;
  itemId: string;
  plannedQty: number;
}): Promise<Result<null>> {
  return run(async () => {
    await setBoxContent(input);
    revalidateAllocations();
    return null;
  });
}

export async function deleteBoxAction(boxId: string): Promise<Result<{ label: string }>> {
  return run(async () => {
    const deleted = await deleteBox(boxId);
    revalidateAllocations();
    return deleted;
  });
}

export async function allocateCostumeAction(input: {
  eventId: string;
  sid: string;
  itemCode: string;
}): Promise<Result<{ allocationId: string; changed: boolean }>> {
  return run(async () => {
    const result = await allocateCostume(input);
    revalidateAllocations();
    return result;
  });
}

/**
 * Swap ONE piece for another.
 *
 * Separate from `allocateCostumeAction` because allocating now ADDS. A woman
 * in a Rajasthani outfit holds the costume and its jewellery; "change" has to
 * say which of them it means, so it takes the allocation id rather than the
 * person.
 */
export async function changeCostumeAllocationAction(
  allocationId: string,
  itemCode: string,
): Promise<Result<{ allocationId: string; changed: boolean }>> {
  return run(async () => {
    const result = await changeCostumeAllocation(allocationId, itemCode);
    revalidateAllocations();
    return result;
  });
}

export async function removeCostumeAllocationAction(
  allocationId: string,
): Promise<Result<{ sid: string; code: string }>> {
  return run(async () => {
    const removed = await removeCostumeAllocation(allocationId);
    revalidateAllocations();
    return removed;
  });
}

/**
 * Correct an item's total stock.
 *
 * Narrow on purpose: quantity only. Damaged and lost are set through the
 * return desk, where somebody is looking at the actual object — letting them be
 * set here as well is how two numbers describing the same thing start
 * disagreeing.
 *
 * Revalidates only what the number changes: availability shows on the desk and
 * the collect screen. It does NOT revalidate the whole layout, because a stock
 * correction has no bearing on packing, allocations or the audit view, and this
 * runs once per item during a count.
 */
export async function setItemTotalAction(
  itemId: string,
  totalQty: number,
): Promise<Result<{ totalQty: number }>> {
  return run(async () => {
    const item = await updateItem({ id: itemId, totalQty });
    revalidatePath("/setup/inventory");
    revalidatePath("/person", "layout");
    return { totalQty: item.totalQty };
  });
}
