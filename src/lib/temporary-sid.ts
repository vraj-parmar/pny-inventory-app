import type { Prisma } from "@/generated/prisma/client";

/**
 * Allocates the next temporary SID (`T-0001`, `T-0002`, …).
 *
 * Backed by a Postgres sequence (`temporary_sid_seq`), NOT by `MAX + 1`.
 *
 * `MAX + 1` under an advisory lock is how item codes work, and it is wrong
 * here for a reason item codes do not have: an item is never deleted, and a
 * temporary person might be. `MAX + 1` over surviving rows reuses a number once
 * its holder is gone — and because the audit log is append-only and outlives
 * the person, a reissued `T-0007` would silently conflate two different people
 * under one SID in the permanent record. That record is the entire
 * justification for allowing temporary people at all, so it has to stay honest.
 *
 * A sequence never reuses, and is atomic on its own, so no lock is needed. A
 * rolled-back transaction consumes its number and leaves a gap; a gap in
 * T-numbers costs nothing and is far cheaper than a collision.
 *
 * THE FORMAT IS ALL DIGITS, LEADING ZERO. `00001`, `00002`, and so on.
 *
 * It used to be `T-0001`, which the app could mint but could not accept: the
 * desk's SID field is a numeric keypad, because every directory SID is a
 * number, so on a phone there is physically no way to type `T` or `-`. The app
 * was issuing identifiers its own front door rejected, and the people holding
 * them could not be looked up at all.
 *
 * A leading zero is safe because no directory SID has one — they come from a
 * spreadsheet, and a spreadsheet strips leading zeros from numbers, so one
 * could not survive the import even if it existed. Directory SIDs seen so far
 * are four and five digits (`1001`, `99338`).
 *
 * THE PREFIX IS FOR HUMANS ONLY. `Person.isTemporary` is a column precisely so
 * that no code anywhere infers temporariness from the string, which is why this
 * format could change at all.
 */

/** Change this and the format changes everywhere. */
const PREFIX = "0";

/** Matches exactly what this allocator produces, and nothing else. */
export const TEMPORARY_SID_PATTERN = /^0\d{4,}$/;

export function isTemporarySidFormat(sid: string): boolean {
  return TEMPORARY_SID_PATTERN.test(sid.trim());
}

export async function allocateTemporarySid(
  tx: Prisma.TransactionClient,
): Promise<string> {
  const rows = await tx.$queryRaw<Array<{ next: bigint }>>`
    SELECT nextval('temporary_sid_seq') AS next
  `;

  const next = rows[0]?.next ?? 1n;
  // Padded to four so the whole thing is five digits: long enough to look like
  // a SID, short enough to read aloud across a tent.
  return `${PREFIX}${String(next).padStart(4, "0")}`;
}
