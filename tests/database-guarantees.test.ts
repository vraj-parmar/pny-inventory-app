import { afterAll, describe, expect, it } from "vitest";

import { db } from "@/lib/db";
import { lockItems } from "@/lib/tx";

/**
 * Integration tests for the two database-level guarantees the whole design
 * rests on. Both run against the Neon "test" branch, never the live database.
 *
 *   1. AuditLog is append-only        — docs/13-audit-and-privacy.md
 *   2. Item row locks serialise       — docs/16-architecture.md, NFR-05
 *
 * These are guarantees, not behaviours: if either regresses, quantities can
 * drift and history can be rewritten, and neither failure is loud at runtime.
 */

afterAll(async () => {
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
    const item = await db.item.findFirst({ select: { id: true } });
    if (!item) {
      throw new Error("test branch has no items — run `npm run seed -- --samples`");
    }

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
    const items = await db.item.findMany({ take: 3, select: { id: true } });
    if (items.length < 3) {
      throw new Error("test branch needs at least 3 items");
    }
    const ids = items.map((i) => i.id);

    // Same set, opposite orders. Ordering inside lockItems is what prevents
    // these two deadlocking against each other.
    await Promise.all([
      db.$transaction(async (tx) => lockItems(tx, ids)),
      db.$transaction(async (tx) => lockItems(tx, [...ids].reverse())),
    ]);
  });
});
