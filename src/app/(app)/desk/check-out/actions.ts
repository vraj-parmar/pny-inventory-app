"use server";

import { revalidatePath } from "next/cache";

import { toResult } from "@/lib/errors";
import {
  beginCheckout,
  cancelCheckout,
  completeCheckout,
  confirmCheckout,
} from "@/lib/services/checkout";
import type { PickList } from "@/lib/services/checkout";
import { getPickList } from "@/lib/services/checkout";
import { listItems } from "@/lib/services/items";
import type { PersonSummary } from "@/lib/services/people";
import { lookupBySid, revealPhone, setPhone } from "@/lib/services/people";

/**
 * Check-out server actions (docs/06-flow-check-out.md).
 *
 * Thin: they shape input and hand off to the service, which owns permissions,
 * scoping, transactions and audit.
 */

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

export async function lookupSidAction(sid: string): Promise<Result<PersonSummary>> {
  return run(async () => {
    const person = await lookupBySid(sid);
    // FR-90: the interaction began. Nothing is committed yet.
    await beginCheckout(person.sid);
    return person;
  });
}

export async function revealPhoneAction(sid: string): Promise<Result<{ phone: string }>> {
  return run(() => revealPhone({ sid, context: "check-out" }));
}

export async function setPhoneAction(
  sid: string,
  phone: string,
): Promise<Result<null>> {
  return run(async () => {
    await setPhone({ sid, phone });
    return null;
  });
}

export interface PickableItem {
  id: string;
  code: string;
  name: string;
  category: string | null;
  available: number;
  onLoan: number;
  rack: number | null;
  rowLetter: string | null;
  box: number | null;
}

export async function searchItemsAction(query: string): Promise<Result<PickableItem[]>> {
  return run(async () => {
    const items = await listItems({ search: query || undefined, sort: "code" });
    return items.slice(0, 40).map((item) => ({
      id: item.id,
      code: item.code,
      name: item.name,
      category: item.category,
      available: item.quantities.available,
      onLoan: item.quantities.onLoan,
      rack: item.rack,
      rowLetter: item.rowLetter,
      box: item.box,
    }));
  });
}

export async function confirmCheckoutAction(input: {
  requestId: string;
  personId: string;
  lines: Array<{ itemId: string; qty: number; expectedReturnDate: string }>;
}): Promise<Result<PickList>> {
  return run(async () => {
    const { transactionId } = await confirmCheckout(input);
    const pickList = await getPickList(transactionId);
    if (!pickList) throw new Error("Could not load the pick list");

    revalidatePath("/inventory");
    revalidatePath("/");
    return pickList;
  });
}

export async function completeCheckoutAction(
  transactionId: string,
): Promise<Result<null>> {
  return run(async () => {
    await completeCheckout(transactionId);
    revalidatePath("/inventory");
    revalidatePath("/");
    return null;
  });
}

export async function cancelCheckoutAction(
  transactionId: string,
  reason: string,
): Promise<Result<null>> {
  return run(async () => {
    await cancelCheckout(transactionId, reason);
    revalidatePath("/inventory");
    revalidatePath("/");
    return null;
  });
}
