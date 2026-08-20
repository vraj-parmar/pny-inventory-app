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
 * THE FORMAT. `T-` then at least four zero-padded digits, no second hyphen.
 * Directory SIDs are numeric (`1001`, `99338`), so the prefix cannot collide
 * with one; test fixtures carry a second hyphen (`T-DIR-`, `TEST-MAIL-`), so
 * they cannot collide either in a database shared by the whole suite.
 */

/** Matches exactly what this allocator produces, and nothing else. */
export const TEMPORARY_SID_PATTERN = /^T-\d{4,}$/;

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
  return `T-${String(next).padStart(4, "0")}`;
}
