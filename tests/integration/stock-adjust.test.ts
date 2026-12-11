import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Correcting a stock count.
 *
 * The whole risk of this screen is one number: `totalQty` must never fall below
 * what is out, damaged or lost. Below that floor `available` goes negative, and
 * a negative availability is the system denying the existence of stock that
 * somebody is physically holding — the same class of fault as v1 inventing
 * units nobody had.
 *
 * The floor is not decoration during an event, either. A stocktake checks
 * everything out on one name, at which point the floor IS the whole quantity
 * and totals can only go up. That is the state these tests are written in.
 */

const TEST_USER_ID = "test-user-stock";

vi.mock("@/lib/auth", () => ({
  auth: async () => {
    const { sessionForUser } = await import("./support/auth-mock");
    return sessionForUser(TEST_USER_ID);
  },
  signIn: async () => undefined,
  signOut: async () => undefined,
  handlers: {},
}));

const { db } = await import("@/lib/db");
const { updateItem, getItem } = await import("@/lib/services/items");
const { confirmCollection, completeCollection } = await import("@/lib/services/collect");

const SUFFIX = Date.now().toString(36);
const sid = (n: string) => `S${n}${SUFFIX}`;

let prop = "";
let personId = "";

beforeAll(async () => {
  await db.user.upsert({
    where: { id: TEST_USER_ID },
    create: {
      id: TEST_USER_ID,
      email: `stock-${SUFFIX}@example.invalid`,
      role: "OWNER",
      genderScope: "BOTH",
      isActive: true,
    },
    update: { role: "OWNER", genderScope: "BOTH", isActive: true },
  });

  const max = await db.item.aggregate({ where: { type: "PROP" }, _max: { seq: true } });
  const seq = (max._max.seq ?? 0) + 17_000;
  prop = (
    await db.item.create({
      data: { code: `P-${seq}`, type: "PROP", seq, name: "Stock probe", totalQty: 100 },
    })
  ).id;

  personId = (
    await db.person.create({
      data: { sid: sid("HOLD"), firstName: "Stock", surname: "Holder", gender: "GENTS" },
    })
  ).id;
});

afterAll(async () => {
  await db.checkoutLine.deleteMany({ where: { transaction: { performedByUserId: TEST_USER_ID } } });
  await db.checkoutTransaction.deleteMany({ where: { performedByUserId: TEST_USER_ID } });
  await db.person.deleteMany({ where: { id: personId } });
  await db.item.deleteMany({ where: { id: prop } });
  await db.user.deleteMany({ where: { id: TEST_USER_ID } });
  await db.$disconnect();
});

describe("with nothing out", () => {
  it("moves the total up, and availability follows", async () => {
    const before = await getItem(prop);
    expect(before!.quantities.available).toBe(100);

    await updateItem({ id: prop, totalQty: 130 });

    const after = await getItem(prop);
    expect(after!.totalQty).toBe(130);
    expect(after!.quantities.available).toBe(130);
  });

  it("moves the total down when nothing is holding it up", async () => {
    // A genuine correction: the number was typed wrong, not stock lost.
    await updateItem({ id: prop, totalQty: 90 });
    expect((await getItem(prop))!.quantities.available).toBe(90);
  });

  it("refuses a negative total", async () => {
    await expect(updateItem({ id: prop, totalQty: -1 })).rejects.toThrow();
  });
});

describe("with stock on loan", () => {
  it("still allows the total to rise", async () => {
    const { collectionId } = await confirmCollection({
      requestId: randomUUID(),
      personId,
      boxIds: [],
      costumeAllocationIds: [],
      lines: [{ itemId: prop, qty: 90, boxId: null, expectedReturnDate: "2026-09-02" }],
    });
    await completeCollection(collectionId);

    const out = await getItem(prop);
    expect(out!.quantities.onLoan).toBe(90);
    expect(out!.quantities.available).toBe(0);

    // Finding more is always safe — it cannot make availability negative.
    await updateItem({ id: prop, totalQty: 95 });
    expect((await getItem(prop))!.quantities.available).toBe(5);
  });

  it("REFUSES a total below what is out, and says why", async () => {
    /**
     * The one that matters. 90 are in somebody's hands; claiming there are only
     * 50 in the world would make availability -40 and let the desk promise
     * units that do not exist.
     */
    await expect(updateItem({ id: prop, totalQty: 50 })).rejects.toThrow(
      /Cannot set the total below 90/,
    );

    // And nothing moved.
    expect((await getItem(prop))!.totalQty).toBe(95);
  });

  it("allows exactly the floor, which is the boundary not an error", async () => {
    await updateItem({ id: prop, totalQty: 90 });
    const at = await getItem(prop);
    expect(at!.totalQty).toBe(90);
    // Zero available is a real state: everything that exists is out.
    expect(at!.quantities.available).toBe(0);
  });

  it("counts damaged and lost into the floor as well", async () => {
    await db.item.update({ where: { id: prop }, data: { damagedQty: 3, lostQty: 2 } });
    try {
      // 90 out + 3 damaged + 2 lost = 95.
      await expect(updateItem({ id: prop, totalQty: 94 })).rejects.toThrow(/below 95/);
      await expect(updateItem({ id: prop, totalQty: 95 })).resolves.toBeTruthy();
    } finally {
      await db.item.update({ where: { id: prop }, data: { damagedQty: 0, lostQty: 0 } });
    }
  });
});

describe("the audit trail", () => {
  it("records a quantity change as a STOCK ADJUSTMENT, with the delta", async () => {
    await updateItem({ id: prop, totalQty: 120 });

    const row = await db.auditLog.findFirstOrThrow({
      where: { action: "ITEM_STOCK_ADJUSTED", entityId: prop },
      orderBy: { at: "desc" },
      select: { summary: true, data: true },
    });

    /**
     * A distinct action, so "who changed stock during the count" is one filter
     * rather than a read through every ITEM_UPDATED row hunting for a number
     * that moved.
     */
    expect(row.summary).toMatch(/total 9[05] → 120/);
    expect((row.data as Record<string, unknown>)["delta"]).toBeTypeOf("number");
  });

  it("does not call a rename a stock adjustment", async () => {
    await updateItem({ id: prop, name: "Stock probe renamed" });
    const row = await db.auditLog.findFirstOrThrow({
      where: { entityId: prop },
      orderBy: { at: "desc" },
      select: { action: true },
    });
    expect(row.action).toBe("ITEM_UPDATED");
  });
});

describe("access", () => {
  it("is refused without item.manage", async () => {
    await db.user.update({ where: { id: TEST_USER_ID }, data: { role: "VOLUNTEER" } });
    try {
      await expect(updateItem({ id: prop, totalQty: 200 })).rejects.toThrow();
    } finally {
      await db.user.update({ where: { id: TEST_USER_ID }, data: { role: "OWNER" } });
    }
  });
});
