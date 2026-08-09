import type { ItemType, Prisma } from "@/generated/prisma/client";

/**
 * Allocates the next per-type sequence backing an item code (P-000 / C-000).
 *
 * Its own module because it is the one genuinely concurrency-critical piece of
 * item creation, and it deserves to be tested directly.
 *
 * `MAX(seq) + 1` alone is a race: two admins creating a prop at the same moment
 * read the same maximum, and the second insert dies on the (type, seq) unique
 * constraint. Measured, not theorised — with six concurrent creates, four
 * failed with a duplicate-key error without this lock and none failed with it.
 *
 * The transaction-scoped advisory lock serialises allocation for that type only
 * — creating a prop never blocks creating a costume — and releases
 * automatically when the transaction ends, including on rollback.
 *
 * TWO PRECONDITIONS, both required for correctness:
 *
 *   1. Call it INSIDE a transaction. `pg_advisory_xact_lock` is scoped to one,
 *      and outside a transaction it would release immediately.
 *
 *   2. INSERT the row in that SAME transaction. The lock only prevents a
 *      collision because the next caller sees the new row when it reads MAX.
 *      Allocating without inserting hands the same number to everyone who asks
 *      — correct behaviour for a pure read, and useless as an allocator.
 */
export async function allocateItemSequence(
  tx: Prisma.TransactionClient,
  type: ItemType,
): Promise<number> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`item_seq_${type}`}))`;

  const rows = await tx.$queryRaw<Array<{ next: number }>>`
    SELECT COALESCE(MAX(seq), 0) + 1 AS next
    FROM "Item"
    WHERE type = ${type}::"ItemType"
  `;

  return rows[0]?.next ?? 1;
}
