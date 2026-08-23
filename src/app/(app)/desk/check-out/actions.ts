"use server";

import {
  bagsForItems,
  getEntitlements,
  whereToFind,
  type Entitlements,
} from "@/lib/services/entitlements";
import { revalidatePath } from "next/cache";

import { toResult } from "@/lib/errors";
import {
  cancelCheckout,
  completeCheckout,
  confirmCheckout,
} from "@/lib/services/checkout";
import type { PickList } from "@/lib/services/checkout";
import { getOpenCheckoutFor, getPickList } from "@/lib/services/checkout";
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
  return run(() => lookupBySid(sid));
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
  /**
   * Display-ready places to find it — "Box 12", "Bag 7A". There are no shelf
   * locations any more, so this is the only way a volunteer locates anything.
   */
  where: string[];
}

export async function searchItemsAction(
  query: string,
  personId?: string,
  eventId?: string | null,
): Promise<Result<PickableItem[]>> {
  return run(async () => {
    const items = await listItems({ search: query || undefined, sort: "code" });
    const shown = items.slice(0, 40);

    /**
     * Where each one is. There are no shelf locations any more, so an item a
     * volunteer cannot place is one they cannot fetch — this rides along with
     * the search results, not only with the pick-list.
     */
    const ids = shown.map((i) => i.id);
    const places = personId
      ? await whereToFind(personId, ids, eventId)
      : new Map(
          [...(await bagsForItems(ids))].map(([id, bags]) => [id, { boxes: [], bags }]),
        );

    return shown.map((item) => ({
      id: item.id,
      code: item.code,
      name: item.name,
      category: item.category,
      available: item.quantities.available,
      onLoan: item.quantities.onLoan,
      rack: item.rack,
      rowLetter: item.rowLetter,
      box: item.box,
      where: [
        ...(places.get(item.id)?.boxes ?? []).map((label) => `Box ${label}`),
        ...(places.get(item.id)?.bags ?? []).map((label) => `Bag ${label}`),
      ],
    }));
  });
}

export async function confirmCheckoutAction(input: {
  requestId: string;
  personId: string;
  /** Present when this collection is a group's, so the loan is identifiable. */
  groupId?: string | null;
  /** Which day they came for, so the pick-list names the right box. */
  eventId?: string | null;
  /** The boxes and costume allocations this hand-over settles. */
  boxIds?: string[];
  costumeAllocationIds?: string[];
  lines: Array<{
    itemId: string;
    qty: number;
    boxId?: string | null;
    expectedReturnDate: string;
  }>;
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

/**
 * Is there already an unfinished check-out for this person?
 *
 * Asked on every lookup. A confirmed check-out holds its box from the moment it
 * is confirmed, so one abandoned halfway is invisible damage — the box is gone
 * from the desk and no screen admits it exists.
 */
export async function openCheckoutAction(personId: string): Promise<Result<PickList | null>> {
  return run(() => getOpenCheckoutFor(personId));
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

/**
 * What this person is due, across every event.
 *
 * Called straight after the SID lookup on the ordinary path — there is no mode
 * to enter and no event to pick, because a volunteer under queue pressure must
 * not have to remember either. Returns null when the person has nothing
 * allocated, which is a normal case and never blocks the flow.
 */
export async function lookupEntitlementsAction(sid: string): Promise<Result<Entitlements | null>> {
  try {
    return { ok: true, data: await getEntitlements(sid) };
  } catch (error) {
    // Never fatal: the desk falls through to an ordinary check-out.
    const result = toResult(error);
    return result.ok ? { ok: true, data: null } : result;
  }
}
