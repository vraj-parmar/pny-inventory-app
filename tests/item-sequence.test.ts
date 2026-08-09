import { afterAll, describe, expect, it } from "vitest";

import { formatItemCode } from "@/lib/item-code";
import { allocateItemSequence } from "@/lib/item-sequence";
import { db } from "@/lib/db";

/**
 * Concurrent item-code allocation.
 *
 * `MAX(seq) + 1` without the advisory lock is a race that only shows up when
 * two people create an item at the same moment — precisely the situation nobody
 * reproduces by hand, and the one that produces a duplicate-key error in front
 * of an admin.
 */

const CREATED_CODES: string[] = [];

afterAll(async () => {
  if (CREATED_CODES.length > 0) {
    await db.item.deleteMany({ where: { code: { in: CREATED_CODES } } });
  }
  await db.$disconnect();
});

describe("allocateItemSequence", () => {
  it("returns the next free sequence for the type", async () => {
    const highest = await db.item.findFirst({
      where: { type: "PROP" },
      orderBy: { seq: "desc" },
      select: { seq: true },
    });

    const next = await db.$transaction((tx) => allocateItemSequence(tx, "PROP"));
    expect(next).toBe((highest?.seq ?? 0) + 1);
  });

  it("numbers props and costumes independently", async () => {
    const [prop, costume] = await Promise.all([
      db.$transaction((tx) => allocateItemSequence(tx, "PROP")),
      db.$transaction((tx) => allocateItemSequence(tx, "COSTUME")),
    ]);
    // Different sequences; a shared counter would make these collide in meaning.
    expect(prop).toBeGreaterThan(0);
    expect(costume).toBeGreaterThan(0);
  });

  it("gives concurrent creates DISTINCT codes rather than a unique violation", async () => {
    const CONCURRENCY = 5;

    const results = await Promise.all(
      Array.from({ length: CONCURRENCY }, (_, index) =>
        db.$transaction(async (tx) => {
          const seq = await allocateItemSequence(tx, "COSTUME");
          const code = formatItemCode("COSTUME", seq);
          await tx.item.create({
            data: {
              code,
              type: "COSTUME",
              seq,
              name: `Concurrency probe ${index}`,
              totalQty: 0,
              origin: "LONDON",
            },
          });
          return code;
        }),
      ),
    );

    CREATED_CODES.push(...results);

    // Every allocation distinct — this is what the advisory lock buys.
    expect(new Set(results).size).toBe(CONCURRENCY);

    const persisted = await db.item.findMany({
      where: { code: { in: results } },
      select: { code: true },
    });
    expect(persisted).toHaveLength(CONCURRENCY);
  });
});
