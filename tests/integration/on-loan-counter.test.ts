import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * `Item.onLoanQty` must never disagree with the check-out lines.
 *
 * The counter is denormalised so availability is a single-row read instead of
 * an aggregate over the whole return history. The danger of any denormalised
 * counter is that it drifts, and this one drifts SILENTLY into availability —
 * the number two desks depend on to not oversell the last unit. Nothing throws;
 * the figure is simply wrong, in a direction that either strands stock or
 * promises units that do not exist.
 *
 * So every test here does the same thing: perform a real operation through the
 * real service, then assert the counter still equals the truth recomputed from
 * `CheckoutLine`. The operations are chosen to be every path that can move it,
 * plus two that must NOT move it.
 */

const TEST_USER_ID = "test-user-onloan";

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
const { confirmCollection, completeCollection, cancelCollection } = await import(
  "@/lib/services/collect"
);
const { submitReturn, cancelReturn } = await import("@/lib/services/returns");
const { getEodQueue, verifyLine, failLine } = await import("@/lib/services/eod");

const SUFFIX = Date.now().toString(36);
const sid = (n: string) => `L${n}${SUFFIX}`;

const person: Record<string, string> = {};
let prop = "";
let prop2 = "";

/**
 * The counter, and the same figure derived from scratch.
 *
 * Deliberately re-derived in SQL rather than through any application helper: a
 * bug shared between the writer and the checker would cancel out and the test
 * would pass while production was wrong.
 */
async function counterVsTruth(itemId: string) {
  const rows = await db.$queryRaw<Array<{ counter: number; truth: bigint }>>`
    SELECT
      i."onLoanQty" AS counter,
      COALESCE((
        SELECT SUM(cl.qty - cl."verifiedReturnedQty")
        FROM "CheckoutLine" cl
        JOIN "CheckoutTransaction" ct ON ct.id = cl."transactionId"
        WHERE cl."itemId" = i.id
          AND ct.status IN ('AWAITING_HANDOVER', 'COMPLETED')
      ), 0) AS truth
    FROM "Item" i
    WHERE i.id = ${itemId}
  `;
  const row = rows[0]!;
  return { counter: Number(row.counter), truth: Number(row.truth) };
}

/** Asserts no drift, and returns the agreed figure. */
async function assertNoDrift(itemId: string, step: string): Promise<number> {
  const { counter, truth } = await counterVsTruth(itemId);
  expect(counter, `onLoanQty drifted after ${step}`).toBe(truth);
  return counter;
}

async function makePerson(key: string) {
  const row = await db.person.create({
    data: { sid: sid(key), firstName: "Loan", surname: key, gender: "GENTS" },
  });
  person[key] = row.id;
  return row.id;
}

async function collect(key: string, itemId: string, qty: number) {
  const result = await confirmCollection({
    requestId: randomUUID(),
    personId: person[key]!,
    boxIds: [],
    costumeAllocationIds: [],
    lines: [{ itemId, qty, boxId: null, expectedReturnDate: "2026-09-02" }],
  });
  return result.collectionId;
}

beforeAll(async () => {
  await db.user.upsert({
    where: { id: TEST_USER_ID },
    create: {
      id: TEST_USER_ID,
      email: `onloan-${SUFFIX}@example.invalid`,
      role: "OWNER",
      genderScope: "BOTH",
      isActive: true,
    },
    update: { role: "OWNER", genderScope: "BOTH", isActive: true },
  });

  const max = await db.item.aggregate({ where: { type: "PROP" }, _max: { seq: true } });
  const seq = (max._max.seq ?? 0) + 13_000;
  const mk = async (n: number, totalQty: number) =>
    (
      await db.item.create({
        data: { code: `P-${n}`, type: "PROP", seq: n, name: `Loan probe ${n}`, totalQty },
      })
    ).id;
  prop = await mk(seq, 100);
  prop2 = await mk(seq + 1, 1); // deliberately scarce, for the race
});

afterAll(async () => {
  const ids = Object.values(person);
  await db.returnAllocation.deleteMany({
    where: { returnLine: { returnTransaction: { performedByUserId: TEST_USER_ID } } },
  });
  await db.returnLine.deleteMany({
    where: { returnTransaction: { performedByUserId: TEST_USER_ID } },
  });
  await db.returnTransaction.deleteMany({ where: { performedByUserId: TEST_USER_ID } });
  await db.checkoutLine.deleteMany({
    where: { transaction: { performedByUserId: TEST_USER_ID } },
  });
  await db.checkoutTransaction.deleteMany({ where: { performedByUserId: TEST_USER_ID } });
  await db.person.deleteMany({ where: { id: { in: ids } } });
  await db.item.deleteMany({ where: { id: { in: [prop, prop2] } } });
  await db.user.deleteMany({ where: { id: TEST_USER_ID } });
  await db.$disconnect();
});

describe("the whole life of a loan", () => {
  it("agrees with the lines at every single step", async () => {
    await makePerson("FULL");
    const start = await assertNoDrift(prop, "the start");

    // 1 — confirmed. Stock commits here, not at hand-over.
    const collectionId = await collect("FULL", prop, 10);
    expect(await assertNoDrift(prop, "confirm")).toBe(start + 10);

    // 2 — handed over. AWAITING_HANDOVER and COMPLETED both count, so this
    //     must be numerically inert.
    await completeCollection(collectionId);
    expect(await assertNoDrift(prop, "hand-over")).toBe(start + 10);

    // 3 — four handed back, awaiting the check. Physically back, but NOT yet
    //     available: onLoan is qty - verified, so this is inert too.
    await submitReturn({
      requestId: randomUUID(),
      personId: person["FULL"]!,
      lines: [{ itemId: prop, qtyGood: 4, qtyDamaged: 0, qtyLost: 0 }],
    });
    expect(await assertNoDrift(prop, "return submitted")).toBe(start + 10);

    // 4 — verified. NOW the units come off the loan.
    const queue = await getEodQueue();
    const line = queue.lines.find((l) => l.personSid === sid("FULL") && l.actionable)!;
    await verifyLine(line.lineId);
    expect(await assertNoDrift(prop, "eod verify")).toBe(start + 6);
  });

  it("puts the units back when a check FAILS", async () => {
    await makePerson("FAIL");
    await collect("FAIL", prop, 5);
    const before = await assertNoDrift(prop, "second collect");

    await submitReturn({
      requestId: randomUUID(),
      personId: person["FAIL"]!,
      lines: [{ itemId: prop, qtyGood: 5, qtyDamaged: 0, qtyLost: 0 }],
    });

    const queue = await getEodQueue();
    const line = queue.lines.find((l) => l.personSid === sid("FAIL") && l.actionable)!;
    await failLine({ lineId: line.lineId, reason: "NOT_ON_SHELF" });

    /**
     * A failed check is numerically INERT on the item: a pending return never
     * made the units available, so unwinding it cannot take availability away.
     * The debt reopens on the person instead.
     */
    expect(await assertNoDrift(prop, "eod fail")).toBe(before);
  });

  it("releases everything when a collection is cancelled", async () => {
    await makePerson("CANCEL");
    const before = await assertNoDrift(prop, "before cancel");

    const collectionId = await collect("CANCEL", prop, 7);
    expect(await assertNoDrift(prop, "collect to cancel")).toBe(before + 7);

    await cancelCollection(collectionId, "changed their mind");
    // CANCELLED stops counting against stock; the lines stay for the record.
    expect(await assertNoDrift(prop, "cancel")).toBe(before);
  });

  it("re-charges the loan when a return is cancelled", async () => {
    await makePerson("UNRETURN");
    await collect("UNRETURN", prop, 6);
    const onLoan = await assertNoDrift(prop, "collect to un-return");

    const { returnId } = await submitReturn({
      requestId: randomUUID(),
      personId: person["UNRETURN"]!,
      lines: [{ itemId: prop, qtyGood: 6, qtyDamaged: 0, qtyLost: 0 }],
    });
    // Still on loan: pending, not verified.
    expect(await assertNoDrift(prop, "return before cancel")).toBe(onLoan);

    await cancelReturn(returnId, "wrong person");
    expect(await assertNoDrift(prop, "return cancelled")).toBe(onLoan);
  });

  it("survives damage and loss, which never re-enter stock", async () => {
    await makePerson("BROKEN");
    await collect("BROKEN", prop, 4);

    await submitReturn({
      requestId: randomUUID(),
      personId: person["BROKEN"]!,
      lines: [{ itemId: prop, qtyGood: 0, qtyDamaged: 2, qtyLost: 2 }],
    });

    // Damaged and lost arrive already verified, so they DO come off the loan —
    // and are held out of stock by damagedQty / lostQty instead.
    await assertNoDrift(prop, "damage and loss");
  });
});

describe("under contention", () => {
  it("still refuses to oversell the last unit", async () => {
    await makePerson("RACE1");
    await makePerson("RACE2");

    // One unit exists. Two desks confirm at the same moment.
    const results = await Promise.allSettled([
      collect("RACE1", prop2, 1),
      collect("RACE2", prop2, 1),
    ]);

    const ok = results.filter((r) => r.status === "fulfilled");
    const failed = results.filter((r) => r.status === "rejected");
    expect(ok, "exactly one desk should win").toHaveLength(1);
    expect(failed).toHaveLength(1);

    /**
     * The counter is written inside the same locked transaction that checks
     * availability, so the loser cannot have read a stale figure and the
     * winner cannot have left one behind.
     */
    expect(await assertNoDrift(prop2, "a contended confirm")).toBe(1);
  });
});
