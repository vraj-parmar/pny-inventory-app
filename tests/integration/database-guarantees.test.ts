import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { db } from "@/lib/db";
import { lockItems } from "@/lib/tx";

/**
 * Integration tests for the two database-level guarantees the whole design
 * rests on. Both run against the Neon "test" branch, never the live database.
 *
 *   1. AuditLog is append-only        — docs/spec/13-audit-and-privacy.md
 *   2. Item row locks serialise       — docs/spec/16-architecture.md, NFR-05
 *
 * These are guarantees, not behaviours: if either regresses, quantities can
 * drift and history can be rewritten, and neither failure is loud at runtime.
 */

/**
 * The lock tests seed their own items rather than borrowing whatever happens to
 * be in the database. Depending on ambient rows made them pass or fail on the
 * state of an unrelated import, and they went red the moment the catalogue was
 * cleared — a false alarm about a guarantee that had not moved.
 */
const SUFFIX = Date.now().toString(36);
const lockItemIds: string[] = [];

beforeAll(async () => {
  const max = await db.item.aggregate({ where: { type: "PROP" }, _max: { seq: true } });
  const base = (max._max.seq ?? 0) + 5000;
  for (let i = 0; i < 3; i++) {
    const item = await db.item.create({
      data: {
        code: `P-LOCK-${SUFFIX}-${i}`,
        type: "PROP",
        seq: base + i,
        name: `Lock probe ${i}`,
        totalQty: 1,
      },
      select: { id: true },
    });
    lockItemIds.push(item.id);
  }
});

afterAll(async () => {
  await db.item.deleteMany({ where: { id: { in: lockItemIds } } });
  await db.$disconnect();
});

describe("AuditLog is append-only", () => {
  it("allows INSERT but rejects UPDATE, DELETE and TRUNCATE", async () => {
    const row = await db.auditLog.create({
      data: {
        action: "RECONCILIATION_RUN",
        outcome: "SUCCESS",
        summary: "append-only integration test",
      },
    });
    expect(row.id).toBeGreaterThan(0n);

    await expect(
      db.auditLog.update({ where: { id: row.id }, data: { summary: "tampered" } }),
    ).rejects.toThrow(/append-only/);

    await expect(
      db.auditLog.delete({ where: { id: row.id } }),
    ).rejects.toThrow(/append-only/);

    // TRUNCATE does not fire row-level triggers, hence the separate
    // statement-level guard. Without it the entire log could be wiped.
    await expect(
      db.$executeRawUnsafe('TRUNCATE TABLE "AuditLog"'),
    ).rejects.toThrow(/append-only/);

    const survivor = await db.auditLog.findUnique({ where: { id: row.id } });
    expect(survivor).not.toBeNull();
    expect(survivor?.summary).toBe("append-only integration test");
  });
});

describe("item row locking", () => {
  it("is a no-op for an empty id list", async () => {
    await expect(
      db.$transaction(async (tx) => lockItems(tx, [])),
    ).resolves.toBeUndefined();
  });

  it("serialises two transactions contending for the same item", async () => {
    const item = { id: lockItemIds[0]! };

    const order: string[] = [];

    const holder = db.$transaction(async (tx) => {
      await lockItems(tx, [item.id]);
      order.push("A acquired");
      await new Promise((resolve) => setTimeout(resolve, 500));
      order.push("A released");
    });

    // Let A take the lock first.
    await new Promise((resolve) => setTimeout(resolve, 150));

    const waiter = db.$transaction(async (tx) => {
      await lockItems(tx, [item.id]);
      order.push("B acquired");
    });

    await Promise.all([holder, waiter]);

    // B must not acquire until A has finished. This is what stops two desks
    // both promising the last unit of an item.
    expect(order).toEqual(["A acquired", "A released", "B acquired"]);
  });

  it("locks in a consistent order regardless of the order requested", async () => {
    const ids = lockItemIds;

    // Same set, opposite orders. Ordering inside lockItems is what prevents
    // these two deadlocking against each other.
    await Promise.all([
      db.$transaction(async (tx) => lockItems(tx, ids)),
      db.$transaction(async (tx) => lockItems(tx, [...ids].reverse())),
    ]);
  });
});
