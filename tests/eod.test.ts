import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * End-of-day checks, through the real service.
 *
 * Includes worked example 3 from docs/04-quantity-semantics.md — the failed
 * check that reverses allocations and reopens the loan — which is the last
 * untested part of the quantity engine.
 */

const TEST_USER_ID = "test-user-eod";

vi.mock("@/lib/auth", () => ({
  auth: async () => ({ user: { id: TEST_USER_ID } }),
  signIn: async () => undefined,
  signOut: async () => undefined,
  handlers: {},
}));

const { db } = await import("@/lib/db");
const { confirmCheckout } = await import("@/lib/services/checkout");
const { submitCheckin, getOutstanding } = await import("@/lib/services/checkin");
const { verifyLine, failLine, getEodQueue } = await import("@/lib/services/eod");
const { availableForUpdate } = await import("@/lib/quantities");

const SUFFIX = Date.now().toString(36);
const created = { people: [] as string[], items: [] as string[] };
let seq = 0;

async function makePerson(tag: string) {
  const person = await db.person.create({
    data: { sid: `E-${tag}-${SUFFIX}`, firstName: "Test", surname: tag, gender: "GENTS" },
  });
  created.people.push(person.id);
  return person;
}

async function makeItem(name: string, totalQty: number) {
  const max = await db.item.aggregate({ where: { type: "PROP" }, _max: { seq: true } });
  const next = (max._max.seq ?? 0) + 700 + seq++;
  const item = await db.item.create({
    data: { code: `P-${next}`, type: "PROP", seq: next, name, totalQty, origin: "LONDON" },
  });
  created.items.push(item.id);
  return item;
}

async function checkout(personId: string, itemId: string, qty: number, date: string) {
  await confirmCheckout({
    requestId: randomUUID(),
    personId,
    lines: [{ itemId, qty, expectedReturnDate: date }],
  });
}

async function lineState(personId: string, itemId: string) {
  const lines = await db.checkoutLine.findMany({
    where: { personId, itemId },
    select: {
      qty: true,
      verifiedReturnedQty: true,
      pendingReturnedQty: true,
      expectedReturnDate: true,
    },
    orderBy: { expectedReturnDate: "asc" },
  });
  return lines.map((line) => ({
    due: line.expectedReturnDate.toISOString().slice(0, 10),
    stillOwed: line.qty - line.verifiedReturnedQty - line.pendingReturnedQty,
    onLoan: line.qty - line.verifiedReturnedQty,
    pending: line.pendingReturnedQty,
    verified: line.verifiedReturnedQty,
  }));
}

async function goodLineFor(transactionIdOwner: string) {
  const line = await db.returnLine.findFirst({
    where: {
      condition: "GOOD",
      eodStatus: "AWAITING_EOD",
      returnTransaction: { personId: transactionIdOwner },
    },
    select: { id: true },
  });
  if (!line) throw new Error("no awaiting line");
  return line.id;
}

beforeAll(async () => {
  await db.user.upsert({
    where: { id: TEST_USER_ID },
    create: {
      id: TEST_USER_ID,
      email: `eod-test-${SUFFIX}@example.invalid`,
      role: "OWNER",
      genderScope: "BOTH",
      isActive: true,
    },
    update: { role: "OWNER", genderScope: "BOTH", isActive: true },
  });
});

afterAll(async () => {
  const returns = await db.returnTransaction.findMany({
    where: { personId: { in: created.people } },
    select: { id: true },
  });
  const returnLines = await db.returnLine.findMany({
    where: { returnTransactionId: { in: returns.map((r) => r.id) } },
    select: { id: true },
  });
  const checkouts = await db.checkoutTransaction.findMany({
    where: { personId: { in: created.people } },
    select: { id: true },
  });

  await db.returnAllocation.deleteMany({
    where: { returnLineId: { in: returnLines.map((l) => l.id) } },
  });
  await db.returnLine.deleteMany({ where: { id: { in: returnLines.map((l) => l.id) } } });
  await db.returnTransaction.deleteMany({ where: { id: { in: returns.map((r) => r.id) } } });
  await db.checkoutLine.deleteMany({
    where: { transactionId: { in: checkouts.map((t) => t.id) } },
  });
  await db.checkoutTransaction.deleteMany({
    where: { id: { in: checkouts.map((t) => t.id) } },
  });
  await db.item.deleteMany({ where: { id: { in: created.items } } });
  await db.person.deleteMany({ where: { id: { in: created.people } } });
  await db.user.deleteMany({ where: { id: TEST_USER_ID } });
  await db.$disconnect();
});

describe("verifying", () => {
  it("is the ONLY thing that returns stock to available", async () => {
    const person = await makePerson("V1");
    const item = await makeItem("Verify probe", 10);

    await checkout(person.id, item.id, 4, "2026-09-05");
    await submitCheckin({
      requestId: randomUUID(),
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 4, qtyDamaged: 0, qtyLost: 0 }],
    });

    // Handed in, but deliberately NOT back in stock yet.
    expect(await db.$transaction((tx) => availableForUpdate(tx, item.id))).toBe(6);

    await verifyLine(await goodLineFor(person.id));

    expect(await db.$transaction((tx) => availableForUpdate(tx, item.id))).toBe(10);
    const [line] = await lineState(person.id, item.id);
    expect(line).toMatchObject({ verified: 4, pending: 0, onLoan: 0, stillOwed: 0 });
  });
});

describe("worked example 3 — a failed check reverses the whole line", () => {
  it("reopens the loan and puts the remainder back on the right dates", async () => {
    const person = await makePerson("W3");
    const item = await makeItem("Example three", 20);

    await checkout(person.id, item.id, 5, "2026-09-01"); // L1
    await checkout(person.id, item.id, 3, "2026-09-04"); // L2

    await submitCheckin({
      requestId: randomUUID(),
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 6, qtyDamaged: 0, qtyLost: 0 }],
    });

    const availableBefore = await db.$transaction((tx) =>
      availableForUpdate(tx, item.id),
    );

    await failLine({
      lineId: await goodLineFor(person.id),
      reason: "NOT_ON_SHELF",
      note: "only found 5",
    });

    const lines = await lineState(person.id, item.id);
    // Both lines whole again: 5 owed on the earlier date, 3 on the later one.
    expect(lines[0]).toMatchObject({ due: "2026-09-01", stillOwed: 5, pending: 0 });
    expect(lines[1]).toMatchObject({ due: "2026-09-04", stillOwed: 3, pending: 0 });

    // Failing is numerically INERT on the item: a pending return never made
    // stock available, so reversing it cannot take availability away.
    expect(await db.$transaction((tx) => availableForUpdate(tx, item.id))).toBe(
      availableBefore,
    );

    // The person owes all 8 again.
    const outstanding = await getOutstanding(person.id);
    expect(outstanding[0]?.stillOwed).toBe(8);
    expect(outstanding[0]?.dueDate).toBe("2026-09-01");
  });

  it("marks allocations reversed rather than deleting them", async () => {
    const person = await makePerson("W3b");
    const item = await makeItem("Example three b", 10);
    await checkout(person.id, item.id, 3, "2026-09-01");

    const { transactionId } = await submitCheckin({
      requestId: randomUUID(),
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 3, qtyDamaged: 0, qtyLost: 0 }],
    });

    await failLine({ lineId: await goodLineFor(person.id), reason: "WRONG_QUANTITY" });

    const allocations = await db.returnAllocation.findMany({
      where: { returnLine: { returnTransactionId: transactionId } },
      select: { reversedAt: true, reversedByUserId: true },
    });
    expect(allocations.length).toBeGreaterThan(0);
    expect(allocations.every((a) => a.reversedAt !== null)).toBe(true);
    expect(allocations.every((a) => a.reversedByUserId === TEST_USER_ID)).toBe(true);
  });
});

describe("terminal states — the guard", () => {
  it("refuses to verify a line that was already verified", async () => {
    const person = await makePerson("T1");
    const item = await makeItem("Terminal probe", 10);
    await checkout(person.id, item.id, 2, "2026-09-01");
    await submitCheckin({
      requestId: randomUUID(),
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 2, qtyDamaged: 0, qtyLost: 0 }],
    });

    const lineId = await goodLineFor(person.id);
    await verifyLine(lineId);

    // A stale second tab must not re-decide it. In v1 this was the
    // approve-then-reject bug that silently undid a verified return.
    await expect(verifyLine(lineId)).rejects.toThrow(/Already verified/);
    await expect(failLine({ lineId, reason: "OTHER" })).rejects.toThrow(/Already verified/);
  });

  it("refuses to verify a line that already failed", async () => {
    const person = await makePerson("T2");
    const item = await makeItem("Terminal probe b", 10);
    await checkout(person.id, item.id, 2, "2026-09-01");
    await submitCheckin({
      requestId: randomUUID(),
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 2, qtyDamaged: 0, qtyLost: 0 }],
    });

    const lineId = await goodLineFor(person.id);
    await failLine({ lineId, reason: "NOT_ON_SHELF" });

    // The phantom-return bug: a refused return must never count as settled.
    await expect(verifyLine(lineId)).rejects.toThrow(/Already failed/);
  });

  it("lets a corrected quantity be re-entered as a FRESH check-in", async () => {
    const person = await makePerson("T3");
    const item = await makeItem("Re-enter probe", 10);
    await checkout(person.id, item.id, 6, "2026-09-01");

    await submitCheckin({
      requestId: randomUUID(),
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 6, qtyDamaged: 0, qtyLost: 0 }],
    });
    await failLine({ lineId: await goodLineFor(person.id), reason: "WRONG_QUANTITY" });

    // There is no partial verify: fail it, then enter what was really there.
    await submitCheckin({
      requestId: randomUUID(),
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 5, qtyDamaged: 0, qtyLost: 0 }],
    });
    await verifyLine(await goodLineFor(person.id));

    const [line] = await lineState(person.id, item.id);
    expect(line).toMatchObject({ verified: 5, pending: 0, stillOwed: 1 });
    expect(await db.$transaction((tx) => availableForUpdate(tx, item.id))).toBe(9);
  });
});

describe("the queue", () => {
  it("lists awaiting lines and marks damaged/lost as not needing a count", async () => {
    const person = await makePerson("Q1");
    const item = await makeItem("Queue probe", 10);
    await checkout(person.id, item.id, 3, "2026-09-01");

    await submitCheckin({
      requestId: randomUUID(),
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 1, qtyDamaged: 1, qtyLost: 1 }],
    });

    const queue = await getEodQueue();
    const mine = queue.lines.filter((line) => line.personSid === `E-Q1-${SUFFIX}`);

    expect(mine).toHaveLength(3);
    expect(mine.filter((line) => line.actionable)).toHaveLength(1);
    expect(mine.find((line) => line.condition === "GOOD")?.actionable).toBe(true);
    expect(mine.find((line) => line.condition === "DAMAGED")?.actionable).toBe(false);
    expect(mine.find((line) => line.condition === "LOST")?.actionable).toBe(false);
  });

  it("drops a line from the queue once it is decided", async () => {
    const person = await makePerson("Q2");
    const item = await makeItem("Queue probe b", 10);
    await checkout(person.id, item.id, 2, "2026-09-01");
    await submitCheckin({
      requestId: randomUUID(),
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 2, qtyDamaged: 0, qtyLost: 0 }],
    });

    await verifyLine(await goodLineFor(person.id));

    const queue = await getEodQueue();
    expect(
      queue.lines.filter((line) => line.personSid === `E-Q2-${SUFFIX}` && line.actionable),
    ).toHaveLength(0);
  });
});
