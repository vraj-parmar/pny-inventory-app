"use server";

import { getEntitlements, type Entitlements } from "@/lib/services/entitlements";
import { revalidatePath } from "next/cache";

import { toResult } from "@/lib/errors";
import {
  cancelCheckout,
  completeCheckout,
  confirmCheckout,
} from "@/lib/services/checkout";
import type { PickList } from "@/lib/services/checkout";
import { getPickList } from "@/lib/services/checkout";
import { findGroupForLead } from "@/lib/services/groups";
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
  /** Present when this collection is a group's, so the loan is identifiable. */
  groupId?: string | null;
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

export interface GroupPrefillLine {
  item: PickableItem;
  /** What was agreed weeks ago. */
  plannedQty: number;
  /** Prefilled quantity — the plan, capped at what is on the shelf now. */
  qty: number;
  /** Units this group already holds, so a second collection cannot double up. */
  alreadyOut: number;
}

export interface GroupPrefill {
  id: string;
  name: string;
  isPacked: boolean;
  lines: GroupPrefillLine[];
  /** Lines whose plan could not be met from current stock. */
  reduced: Array<{ code: string; plannedQty: number; available: number }>;
}

/**
 * Does this SID lead a group? (FR-72)
 *
 * Called straight after the SID lookup on the ORDINARY check-out path — there
 * is deliberately no "PNY mode" for a volunteer to remember to switch into.
 * Returns null for the overwhelmingly common case and the desk carries on.
 *
 * The prefilled quantity is the plan CAPPED AT CURRENT AVAILABILITY. The plan
 * reserved nothing, so it can legitimately exceed the shelf by the time the day
 * arrives; prefilling the full amount would put a doomed quantity in the basket
 * and light up a submit button that cannot succeed. The cap is surfaced in
 * `reduced` so the shortfall is stated rather than silently applied.
 */
export async function findGroupAction(sid: string): Promise<Result<GroupPrefill | null>> {
  return run(async () => {
    const group = await findGroupForLead(sid);
    if (!group) return null;

    const catalogue = await listItems({ sort: "code" });
    const byId = new Map(catalogue.map((item) => [item.id, item]));

    const lines: GroupPrefillLine[] = [];
    const reduced: GroupPrefill["reduced"] = [];

    for (const allocation of group.allocations) {
      const item = byId.get(allocation.itemId);
      // An item removed from the catalogue since planning is simply not offered.
      if (!item || !item.isActive) continue;

      const available = item.quantities.available;
      const qty = Math.min(allocation.plannedQty, available);

      if (qty < allocation.plannedQty) {
        reduced.push({
          code: item.code,
          plannedQty: allocation.plannedQty,
          available,
        });
      }

      lines.push({
        item: {
          id: item.id,
          code: item.code,
          name: item.name,
          category: item.category,
          available,
          onLoan: item.quantities.onLoan,
          rack: item.rack,
          rowLetter: item.rowLetter,
          box: item.box,
        },
        plannedQty: allocation.plannedQty,
        qty,
        alreadyOut: allocation.alreadyOut,
      });
    }

    return {
      id: group.id,
      name: group.name,
      isPacked: group.isPacked,
      lines,
      reduced,
    };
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
