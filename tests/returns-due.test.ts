import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * The overdue list (docs/09-flow-overdue.md).
 *
 * The rule that matters most: STILL OWED, never gross. v1 showed the gross
 * checkout quantity here and told people they owed items they had already
 * handed back.
 */

const TEST_USER_ID = "test-user-due";

vi.mock("@/lib/auth", () => ({
  auth: async () => ({ user: { id: TEST_USER_ID } }),
  signIn: async () => undefined,
  signOut: async () => undefined,
  handlers: {},
}));

const { db } = await import("@/lib/db");
const { confirmCheckout } = await import("@/lib/services/checkout");
const { submitCheckin } = await import("@/lib/services/checkin");
const { getReturnsDue } = await import("@/lib/services/returns-due");
const { today, addDays } = await import("@/lib/dates");

const SUFFIX = Date.now().toString(36);
const created = { people: [] as string[], items: [] as string[] };
let seq = 0;

const NOW = today();
const YESTERDAY = addDays(NOW, -1);
const TOMORROW = addDays(NOW, 1);

async function makePerson(tag: string) {
  const person = await db.person.create({
    data: { sid: `D-${tag}-${SUFFIX}`, firstName: "Test", surname: tag, gender: "GENTS" },
  });
  created.people.push(person.id);
  return person;
}

async function makeItem(name: string, totalQty: number) {
  const max = await db.item.aggregate({ where: { type: "PROP" }, _max: { seq: true } });
  const next = (max._max.seq ?? 0) + 900 + seq++;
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

/**
 * Rows for ONE person. Every test in this file shares a database, so filtering
 * by anything broader lets earlier tests' rows leak into later assertions.
 */
function only<T extends { sid: string }>(rows: T[], sid: string): T[] {
  return rows.filter((row) => row.sid === sid);
}

beforeAll(async () => {
  await db.user.upsert({
    where: { id: TEST_USER_ID },
    create: {
      id: TEST_USER_ID,
      email: `due-test-${SUFFIX}@example.invalid`,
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

  /**
   * Sweep anything this user still owns before deleting them.
   *
   * TEST_USER_ID is a fixed string, so a run that DIED half way through leaves
   * transactions pointing at it and every future run then fails on the foreign
   * key — a landmine that outlives the run that laid it. Deleting by owner
   * rather than by the ids this run happened to track makes the cleanup
   * self-healing.
   */
  const strayCheckouts = await db.checkoutTransaction.findMany({
    where: { performedByUserId: TEST_USER_ID },
    select: { id: true },
  });
  const strayReturns = await db.returnTransaction.findMany({
    where: { performedByUserId: TEST_USER_ID },
    select: { id: true },
  });
  const strayReturnLines = await db.returnLine.findMany({
    where: { returnTransactionId: { in: strayReturns.map((r) => r.id) } },
    select: { id: true },
  });

  await db.returnAllocation.deleteMany({
    where: { returnLineId: { in: strayReturnLines.map((l) => l.id) } },
  });
  await db.returnLine.deleteMany({
    where: { id: { in: strayReturnLines.map((l) => l.id) } },
  });
  await db.returnTransaction.deleteMany({
    where: { id: { in: strayReturns.map((r) => r.id) } },
  });
  await db.checkoutLine.deleteMany({
    where: { transactionId: { in: strayCheckouts.map((t) => t.id) } },
  });
  await db.checkoutTransaction.deleteMany({
    where: { id: { in: strayCheckouts.map((t) => t.id) } },
  });

  await db.user.deleteMany({ where: { id: TEST_USER_ID } });
  await db.$disconnect();
});

describe("bucketing", () => {
  it("splits overdue, today, tomorrow and later by due date", async () => {
    const person = await makePerson("BUCKET");
    const item = await makeItem("Bucket probe", 50);

    await checkout(person.id, item.id, 1, YESTERDAY);
    await checkout(person.id, item.id, 2, NOW);
    await checkout(person.id, item.id, 3, TOMORROW);
    await checkout(person.id, item.id, 4, addDays(NOW, 5));

    const due = await getReturnsDue();
    expect(only(due.overdue, person.sid).map((r) => r.stillOwed)).toEqual([1]);
    expect(only(due.dueToday, person.sid).map((r) => r.stillOwed)).toEqual([2]);
    expect(only(due.tomorrow, person.sid).map((r) => r.stillOwed)).toEqual([3]);
    expect(only(due.later, person.sid).map((r) => r.stillOwed)).toEqual([4]);
  });

  it("counts days overdue", async () => {
    const person = await makePerson("DAYS");
    const item = await makeItem("Days probe", 10);
    await checkout(person.id, item.id, 1, addDays(NOW, -3));

    const due = await getReturnsDue();
    expect(only(due.overdue, person.sid)[0]?.daysOverdue).toBe(3);
  });
});

describe("still owed, never gross", () => {
  it("shows what remains after a partial return, not what was taken", async () => {
    // v1's live bug: someone who had 5 of 10 verified back was still told they
    // had 10 outstanding.
    const person = await makePerson("PARTIAL");
    const item = await makeItem("Partial probe", 20);
    await checkout(person.id, item.id, 10, YESTERDAY);

    await submitCheckin({
      requestId: randomUUID(),
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 4, qtyDamaged: 0, qtyLost: 0 }],
    });

    const due = await getReturnsDue();
    const row = only(due.overdue, person.sid)[0];
    expect(row?.stillOwed).toBe(6);
    expect(row?.awaitingEod).toBe(4);
  });

  it("DROPS someone entirely the moment they hand everything back", async () => {
    // Even though the EoD check has not run and the stock is not yet
    // available, they owe nothing — chasing them would be wrong.
    const person = await makePerson("CLEARED");
    const item = await makeItem("Cleared probe", 10);
    await checkout(person.id, item.id, 3, YESTERDAY);

    let due = await getReturnsDue();
    expect(only(due.overdue, person.sid)).toHaveLength(1);

    await submitCheckin({
      requestId: randomUUID(),
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 3, qtyDamaged: 0, qtyLost: 0 }],
    });

    due = await getReturnsDue();
    expect(only(due.overdue, person.sid)).toHaveLength(0);
  });

  it("does not chase for damaged or lost units — those settle the loan", async () => {
    const person = await makePerson("DAMAGED");
    const item = await makeItem("Damaged probe", 10);
    await checkout(person.id, item.id, 2, YESTERDAY);

    await submitCheckin({
      requestId: randomUUID(),
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 0, qtyDamaged: 1, qtyLost: 1 }],
    });

    const due = await getReturnsDue();
    expect(only(due.overdue, person.sid)).toHaveLength(0);
  });
});

describe("per line, not per person", () => {
  it("keeps two due dates for the same item as separate obligations", async () => {
    const person = await makePerson("SPLIT");
    const item = await makeItem("Split probe", 20);
    await checkout(person.id, item.id, 5, YESTERDAY);
    await checkout(person.id, item.id, 3, TOMORROW);

    const due = await getReturnsDue();
    expect(only(due.overdue, person.sid)).toHaveLength(1);
    expect(only(due.tomorrow, person.sid)).toHaveLength(1);
  });

  it("after a FIFO partial return, only the later date remains", async () => {
    // Worked example 2: returning 6 of 5+3 settles the earliest line and
    // leaves 2 on the LATER date, so they are no longer overdue.
    const person = await makePerson("FIFO");
    const item = await makeItem("Fifo probe", 20);
    await checkout(person.id, item.id, 5, YESTERDAY);
    await checkout(person.id, item.id, 3, TOMORROW);

    await submitCheckin({
      requestId: randomUUID(),
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 6, qtyDamaged: 0, qtyLost: 0 }],
    });

    const due = await getReturnsDue();
    expect(only(due.overdue, person.sid)).toHaveLength(0);
    expect(only(due.tomorrow, person.sid).map((r) => r.stillOwed)).toEqual([2]);
  });
});

describe("filters", () => {
  it("filters by SID and by item", async () => {
    const a = await makePerson("FA");
    const b = await makePerson("FB");
    const item1 = await makeItem("Filter one", 10);
    const item2 = await makeItem("Filter two", 10);

    await checkout(a.id, item1.id, 1, YESTERDAY);
    await checkout(b.id, item2.id, 1, YESTERDAY);

    const bySid = await getReturnsDue({ sid: a.sid });
    expect(only(bySid.overdue, a.sid).map((r) => r.sid)).toEqual([a.sid]);

    const byItem = await getReturnsDue({ itemId: item2.id });
    expect(only(byItem.overdue, b.sid).map((r) => r.sid)).toEqual([b.sid]);
  });
});

describe("contact details", () => {
  it("reports whether a number exists, never the number", async () => {
    const person = await makePerson("PHONE");
    const item = await makeItem("Phone probe", 10);
    await checkout(person.id, item.id, 1, YESTERDAY);

    let due = await getReturnsDue({ sid: person.sid });
    expect(only(due.overdue, person.sid)[0]?.hasPhone).toBe(false);

    await db.personContact.create({
      data: { personId: person.id, phone: "+33 6 12 34 56 78" },
    });

    due = await getReturnsDue({ sid: person.sid });
    const row = only(due.overdue, person.sid)[0];
    expect(row?.hasPhone).toBe(true);
    // The number itself must never appear in the list payload.
    expect(JSON.stringify(row)).not.toContain("612345678");
    expect(JSON.stringify(row)).not.toContain("+33");
  });
});
