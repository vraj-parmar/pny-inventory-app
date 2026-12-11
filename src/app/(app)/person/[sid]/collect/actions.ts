"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { toResult } from "@/lib/errors";
import type { ConfirmCollectionInput, FetchList } from "@/lib/services/collect";
import {
  cancelCollection,
  completeCollection,
  confirmCollection,
  getFetchList,
  getOpenCollectionFor,
} from "@/lib/services/collect";
import type { PersonDesk } from "@/lib/services/desk";
import { getPersonDesk } from "@/lib/services/desk";
import { listItems } from "@/lib/services/items";
import { bagsForItems } from "@/lib/services/desk";

/**
 * Collect actions. Thin: they shape input and hand off to the service, which
 * owns permissions, scoping, locking, transactions and audit.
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

/** Re-read what is still due. Used to heal the screen after a refusal. */
export async function refreshDeskAction(sid: string): Promise<Result<PersonDesk | null>> {
  return run(() => getPersonDesk(sid));
}

export async function openCollectionAction(personId: string): Promise<Result<FetchList | null>> {
  return run(() => getOpenCollectionFor(personId));
}

export async function confirmCollectionAction(
  input: ConfirmCollectionInput,
): Promise<Result<FetchList>> {
  return run(async () => {
    const { collectionId } = await confirmCollection(input);
    const list = await getFetchList(collectionId);
    if (!list) throw new Error("Could not load the fetch list");
    revalidatePath("/", "layout");
    return list;
  });
}

/**
 * Finishing and cancelling navigate FROM THE SERVER, with redirect(), in the
 * same response as the revalidated data.
 *
 * They used to return, and the screen then called router.push(). On a slow
 * machine the action's own refresh of the current page could land after that
 * push and cancel it, leaving the volunteer on a finished list (seen in CI).
 * redirect() makes the navigation part of the action's response, so nothing
 * can overtake it. It throws, so it must sit outside run(), which catches.
 */
export async function completeCollectionAction(collectionId: string): Promise<Result<null>> {
  const result = await run(async () => {
    await completeCollection(collectionId);
    revalidatePath("/", "layout");
    return null;
  });
  if (result.ok) redirect("/");
  return result;
}

export async function cancelCollectionAction(
  collectionId: string,
  reason: string,
  sid: string,
): Promise<Result<null>> {
  const result = await run(async () => {
    await cancelCollection(collectionId, reason);
    revalidatePath("/", "layout");
    return null;
  });
  // Back to the person, whose collection is still due. `sid` only builds the
  // destination; the service checked the collection itself.
  if (result.ok) redirect(`/person/${encodeURIComponent(sid)}`);
  return result;
}

export interface ExtraItem {
  id: string;
  code: string;
  name: string;
  available: number;
  bags: string[];
}

/**
 * Searching for something to add that was never allocated.
 *
 * Adding extras must NEVER be restricted — somebody always needs a spare dupatta
 * — so this searches the whole catalogue rather than the person's allocation.
 * Bags come along because an extra still has to be found somewhere.
 */
export async function searchExtrasAction(query: string): Promise<Result<ExtraItem[]>> {
  return run(async () => {
    const items = await listItems({ search: query || undefined, sort: "code" });
    const shown = items.slice(0, 40);
    const bags = await bagsForItems(shown.map((item) => item.id));

    return shown.map((item) => ({
      id: item.id,
      code: item.code,
      name: item.name,
      available: item.quantities.available,
      bags: bags.get(item.id) ?? [],
    }));
  });
}
