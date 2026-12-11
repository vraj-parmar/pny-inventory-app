import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * The end-of-day check.
 *
 * This is where a pending return becomes a real one, and the two outcomes move
 * the counters in opposite directions:
 *
 *   VERIFY moves units from `pendingReturnedQty` to `verifiedReturnedQty`, and
 *   only then does availability go up.
 *   FAIL reverses the allocations and puts the debt back, and must be
 *   numerically INERT on the item — a pending return never made stock
 *   available, so unwinding it cannot take availability away.
 *
 * Get either backwards and the number is merely wrong, never loud. So these
 * assert availability either side of both transitions, and pin that VERIFIED
 * and FAILED are terminal.
 */

const TEST_USER_ID = "test-user-eod";

vi.mock("@/lib/auth", () => ({
  /**
   * Reads the user row, exactly as the adapter's Session ⋈ User join does, so
   * a role or scope changed mid-test takes effect on the next call.
   */
  auth: async () => {
    const { sessionForUser } = await import("./support/auth-mock");
    return sessionForUser(TEST_USER_ID);
  },
  signIn: async () => undefined,
  signOut: async () => undefined,
  handlers: {},
}));

const { db } = await import("@/lib/db");
const { getEodQueue, verifyLine, failLine } = await import("@/lib/services/eod");
const { submitReturn } = await import("@/lib/services/returns");
const { getPersonDesk } = await import("@/lib/services/desk");
const { quantitiesForItems, syncOnLoan } = await import("@/lib/quantities");

const SUFFIX = Date.now().toString(36);
const sid = (n: string) => `E${n}${SUFFIX}`;

const person: Record<string, string> = {};
let prop = "";

async function available(): Promise<number> {
  const item = await db.item.findUniqueOrThrow({
    where: { id: prop },
    select: { id: true, totalQty: true, damagedQty: true, lostQty: true },
  });
  return (await quantitiesForItems(db, [item])).get(prop)!.available;
}

/** Gives somebody a loan directly, so the test is about the CHECK, not collection. */
async function lend(key: string, qty: number) {
  const row = await db.person.create({
    data: { sid: sid(key), firstName: "Eod", surname: key, gender: "GENTS" },
  });
  person[key] = row.id;

  await db.checkoutTransaction.create({
    data: {
      requestId: randomUUID(),
      personId: row.id,
      performedByUserId: TEST_USER_ID,
      status: "COMPLETED",
      lines: {
        create: [
          { personId: row.id, itemId: prop, qty, expectedReturnDate: new Date("2026-09-02") },
        ],
      },
    },
  });

  /**
   * Writing the line directly skips `confirmCollection`, and therefore skips
   * the `syncOnLoan` it does — so `Item.onLoanQty` would stay behind until some
   * later service call corrected it, and availability would read high until
   * then. Doing it here keeps this shortcut faithful to the real path.
   */
  await syncOnLoan(db, [prop]);
  return row.id;
}

async function handBack(key: string, qtyGood: number, qtyDamaged = 0, qtyLost = 0) {
  return (
    await submitReturn({
      requestId: randomUUID(),
      personId: person[key]!,
      lines: [{ itemId: prop, qtyGood, qtyDamaged, qtyLost }],
    })
  ).returnId;
}

async function lineFor(key: string) {
  const queue = await getEodQueue();
  return queue.lines.find((l) => l.personSid === sid(key) && l.actionable)!;
}

beforeAll(async () => {
  await db.user.upsert({
    where: { id: TEST_USER_ID },
    create: {
      id: TEST_USER_ID,
      email: `eod-${SUFFIX}@example.invalid`,
      role: "OWNER",
      genderScope: "BOTH",
      isActive: true,
    },
    update: { role: "OWNER", genderScope: "BOTH", isActive: true },
  });

  const max = await db.item.aggregate({ where: { type: "PROP" }, _max: { seq: true } });
  const seq = (max._max.seq ?? 0) + 6000;
  prop = (
    await db.item.create({
      data: { code: `P-${seq}`, type: "PROP", seq, name: "EoD probe", totalQty: 50 },
    })
  ).id;
});

afterAll(async () => {
  const ids = Object.values(person);
  await db.returnTransaction.deleteMany({ where: { performedByUserId: TEST_USER_ID } });
  await db.checkoutLine.deleteMany({
    where: { transaction: { performedByUserId: TEST_USER_ID } },
  });
  await db.checkoutTransaction.deleteMany({ where: { performedByUserId: TEST_USER_ID } });
  await db.person.deleteMany({ where: { id: { in: ids } } });
  await db.item.deleteMany({ where: { id: prop } });
  await db.user.deleteMany({ where: { id: TEST_USER_ID } });
  await db.$disconnect();
});

describe("what reaches the queue", () => {
  it("a good return waits to be counted", async () => {
    await lend("01", 3);
    await handBack("01", 3);

    const line = await lineFor("01");
    expect(line).toBeDefined();
    expect(line.qty).toBe(3);
    expect(line.condition).toBe("GOOD");
    expect(line.actionable).toBe(true);
  });

  it("damaged and lost arrive already verified — there is nothing to count", async () => {
    await lend("02", 2);
    await handBack("02", 0, 1, 1);

    const queue = await getEodQueue();
    const mine = queue.lines.filter((l) => l.personSid === sid("02"));
    expect(mine).toHaveLength(2);
    // Shown for awareness, so a checker knows two units were written off, but
    // not actionable: no shelf count can confirm a thing that is gone.
    expect(mine.every((l) => !l.actionable)).toBe(true);
  });

  it("the queue says which box to walk to", async () => {
    const line = await lineFor("01");
    // No box on these fixtures, but the shape must be right — a missing field
    // reads as "not in a box", which is a different claim from "unknown".
    expect(Array.isArray(line.bagLabels)).toBe(true);
    expect(line.boxLabel === null || typeof line.boxLabel === "string").toBe(true);
  });
});

describe("verifying", () => {
  it("moves the units from pending to verified, and ONLY then frees the stock", async () => {
    await lend("03", 4);

    const beforeReturn = await available();
    await handBack("03", 4);

    // Handing back does not free anything: it might not be on the shelf.
    expect(await available()).toBe(beforeReturn);

    const line = await lineFor("03");
    await verifyLine(line.lineId);

    // Now it is.
    expect(await available()).toBe(beforeReturn + 4);

    const checkoutLine = await db.checkoutLine.findFirstOrThrow({
      where: { personId: person["03"]!, itemId: prop },
      select: { verifiedReturnedQty: true, pendingReturnedQty: true },
    });
    expect(checkoutLine.verifiedReturnedQty).toBe(4);
    expect(checkoutLine.pendingReturnedQty).toBe(0);
  });

  it("is terminal, and says who got there first", async () => {
    const done = await db.returnLine.findFirstOrThrow({
      where: { returnTransaction: { personId: person["03"]! }, eodStatus: "VERIFIED" },
      select: { id: true },
    });
    // Two checkers with the same stale list is all it takes.
    await expect(verifyLine(done.id)).rejects.toThrow(/already verified/i);
    await expect(failLine({ lineId: done.id, reason: "OTHER" })).rejects.toThrow(
      /already verified/i,
    );
  });

  it("leaves the queue once counted", async () => {
    const queue = await getEodQueue();
    expect(queue.lines.filter((l) => l.personSid === sid("03") && l.actionable)).toHaveLength(0);
  });
});

describe("failing", () => {
  it("reopens the loan and is numerically inert on the item", async () => {
    await lend("04", 5);
    const beforeReturn = await available();

    await handBack("04", 5);
    expect((await getPersonDesk(sid("04")))?.held).toHaveLength(0);

    const line = await lineFor("04");
    await failLine({ lineId: line.lineId, reason: "NOT_ON_SHELF", note: "not there" });

    // They owe it again.
    const desk = await getPersonDesk(sid("04"));
    expect(desk!.held[0]!.lines[0]!.stillOwed).toBe(5);
    expect(desk?.awaitingEod).toBe(0);

    // And availability has not moved in either direction: a pending return
    // never made these available, so unwinding it cannot take them away.
    expect(await available()).toBe(beforeReturn);
  });

  it("reverses the allocations rather than deleting them", async () => {
    const allocations = await db.returnAllocation.findMany({
      where: { returnLine: { returnTransaction: { personId: person["04"]! } } },
      select: { reversedAt: true, reversedByUserId: true },
    });
    expect(allocations.length).toBeGreaterThan(0);
    expect(allocations.every((a) => a.reversedAt !== null)).toBe(true);
    expect(allocations.every((a) => a.reversedByUserId === TEST_USER_ID)).toBe(true);
  });

  it("records the reason, so the queue is evidence and not just clicks", async () => {
    const failed = await db.returnLine.findFirstOrThrow({
      where: { returnTransaction: { personId: person["04"]! }, eodStatus: "FAILED" },
      select: { eodFailReason: true, eodNote: true, eodCheckedByUserId: true },
    });
    expect(failed.eodFailReason).toBe("NOT_ON_SHELF");
    expect(failed.eodNote).toBe("not there");
    expect(failed.eodCheckedByUserId).toBe(TEST_USER_ID);
  });

  it("is terminal too", async () => {
    const failed = await db.returnLine.findFirstOrThrow({
      where: { returnTransaction: { personId: person["04"]! }, eodStatus: "FAILED" },
      select: { id: true },
    });
    await expect(verifyLine(failed.id)).rejects.toThrow(/already failed/i);
    await expect(failLine({ lineId: failed.id, reason: "OTHER" })).rejects.toThrow(
      /already failed/i,
    );
  });

  it("and the re-entered count can then be verified normally", async () => {
    // The correction is a FRESH return, not an edit of the failed one.
    await handBack("04", 5);
    const line = await lineFor("04");
    const before = await available();

    await verifyLine(line.lineId);

    expect(await available()).toBe(before + 5);
    expect((await getPersonDesk(sid("04")))?.held).toHaveLength(0);
  });
});

describe("two checkers, one line", () => {
  it("concurrent verifies cannot both win", async () => {
    await lend("05", 2);
    await handBack("05", 2);
    const line = await lineFor("05");

    const results = await Promise.allSettled([
      verifyLine(line.lineId),
      verifyLine(line.lineId),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);

    // And the units moved exactly once.
    const checkoutLine = await db.checkoutLine.findFirstOrThrow({
      where: { personId: person["05"]!, itemId: prop },
      select: { verifiedReturnedQty: true, pendingReturnedQty: true },
    });
    expect(checkoutLine.verifiedReturnedQty).toBe(2);
    expect(checkoutLine.pendingReturnedQty).toBe(0);
  });

  it("a verify racing a fail cannot both land", async () => {
    await lend("06", 2);
    await handBack("06", 2);
    const line = await lineFor("06");

    const results = await Promise.allSettled([
      verifyLine(line.lineId),
      failLine({ lineId: line.lineId, reason: "WRONG_QUANTITY" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);

    const row = await db.returnLine.findUniqueOrThrow({
      where: { id: line.lineId },
      select: { eodStatus: true },
    });
    expect(["VERIFIED", "FAILED"]).toContain(row.eodStatus);
  });
});
