"use server";

import { revalidatePath } from "next/cache";

import { toResult } from "@/lib/errors";
import type { DropOffList, OutstandingGroup, OutstandingItem } from "@/lib/services/checkin";
import {
  cancelCheckin,
  completeCheckin,
  getDropOffList,
  getOutstanding,
  groupOutstanding,
  submitCheckin,
} from "@/lib/services/checkin";
import type { PersonSummary } from "@/lib/services/people";
import { lookupBySid, searchPeople } from "@/lib/services/people";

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

export interface LoanView {
  person: PersonSummary;
  items: OutstandingItem[];
  /** The same items as the desk settles them: a box at a time. */
  groups: OutstandingGroup[];
}

export async function loadLoanAction(sid: string): Promise<Result<LoanView>> {
  return run(async () => {
    const person = await lookupBySid(sid);
    const items = await getOutstanding(person.id);
    return { person, items, groups: groupOutstanding(items) };
  });
}

export async function loadLoanByIdAction(
  personId: string,
  sid: string,
): Promise<Result<LoanView>> {
  return run(async () => {
    const person = await lookupBySid(sid);
    const items = await getOutstanding(personId);
    return { person, items, groups: groupOutstanding(items) };
  });
}

/** For on-behalf returns: find the loan owner by SID or name (FR-38). */
export async function searchPeopleAction(
  query: string,
): Promise<Result<PersonSummary[]>> {
  return run(() => searchPeople(query));
}

export async function submitCheckinAction(input: {
  requestId: string;
  personId: string;
  returnedByPersonId: string | null;
  lines: Array<{
    itemId: string;
    qtyGood: number;
    qtyDamaged: number;
    qtyLost: number;
    note?: string;
  }>;
}): Promise<Result<DropOffList>> {
  return run(async () => {
    const { transactionId } = await submitCheckin(input);
    const dropOff = await getDropOffList(transactionId);
    if (!dropOff) throw new Error("Could not load the drop-off list");

    revalidatePath("/inventory");
    revalidatePath("/");
    return dropOff;
  });
}

export async function completeCheckinAction(
  transactionId: string,
): Promise<Result<null>> {
  return run(async () => {
    await completeCheckin(transactionId);
    revalidatePath("/inventory");
    revalidatePath("/");
    return null;
  });
}

export async function cancelCheckinAction(
  transactionId: string,
  reason: string,
): Promise<Result<null>> {
  return run(async () => {
    await cancelCheckin(transactionId, reason);
    revalidatePath("/inventory");
    revalidatePath("/");
    return null;
  });
}
