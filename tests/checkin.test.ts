import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Check-in, exercised through the REAL service.
 *
 * These are the worked examples from docs/04-quantity-semantics.md, executed
 * rather than computed on paper. If a number here disagrees with that document,
 * one of the two is wrong — do not just update the expectation.
 */

const TEST_USER_ID = "test-user-checkin";

vi.mock("@/lib/auth", () => ({
  auth: async () => ({ user: { id: TEST_USER_ID } }),
  signIn: async () => undefined,
  signOut: async () => undefined,
  handlers: {},
}));

const { db } = await import("@/lib/db");
const { confirmCheckout } = await import("@/lib/services/checkout");
const { submitCheckin, getOutstanding, cancelCheckin } = await import(
  "@/lib/services/checkin"
);
const { availableForUpdate } = await import("@/lib/quantities");

const SUFFIX = Date.now().toString(36);
const created = { people: [] as string[], items: [] as string[] };

async function makePerson(tag: string, gender: "GENTS" | "LADIES" = "GENTS") {
  const person = await db.person.create({
    data: { sid: `K-${tag}-${SUFFIX}`, firstName: "Test", surname: tag, gender },
  });
  created.people.push(person.id);
  return person;
}

let seq = 0;
async function makeItem(name: string, totalQty: number) {
  const max = await db.item.aggregate({ where: { type: "PROP" }, _max: { seq: true } });
  const next = (max._max.seq ?? 0) + 500 + seq++;
  const item = await db.item.create({
    data: { code: `P-${next}`, type: "PROP", seq: next, name, totalQty, origin: "LONDON" },
  });
  created.items.push(item.id);
  return item;
}

/** Checks out `qty` of `item` to `person`, due on `date`. */
async function checkout(personId: string, itemId: string, qty: number, date: string) {
  const result = await confirmCheckout({
    requestId: randomUUID(),
    personId,
    lines: [{ itemId, qty, expectedReturnDate: date }],
  });
  return result.transactionId;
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
    qty: line.qty,
    verified: line.verifiedReturnedQty,
    pending: line.pendingReturnedQty,
    stillOwed: line.qty - line.verifiedReturnedQty - line.pendingReturnedQty,
    onLoan: line.qty - line.verifiedReturnedQty,
  }));
}

beforeAll(async () => {
  await db.user.upsert({
    where: { id: TEST_USER_ID },
    create: {
      id: TEST_USER_ID,
      email: `checkin-test-${SUFFIX}@example.invalid`,
      role: "OWNER",
      genderScope: "BOTH",
      isActive: true,
    },
    update: { role: "OWNER", genderScope: "BOTH", isActive: true },
  });
});

afterAll(async () => {
  const transactions = await db.checkoutTransaction.findMany({
    where: { personId: { in: created.people } },
    select: { id: true },
  });
  const returns = await db.returnTransaction.findMany({
    where: { personId: { in: created.people } },
    select: { id: true },
  });
  const returnLines = await db.returnLine.findMany({
    where: { returnTransactionId: { in: returns.map((r) => r.id) } },
    select: { id: true },
  });

  await db.returnAllocation.deleteMany({
    where: { returnLineId: { in: returnLines.map((l) => l.id) } },
  });
  await db.returnLine.deleteMany({ where: { id: { in: returnLines.map((l) => l.id) } } });
  await db.returnTransaction.deleteMany({ where: { id: { in: returns.map((r) => r.id) } } });
  await db.checkoutLine.deleteMany({
    where: { transactionId: { in: transactions.map((t) => t.id) } },
  });
  await db.checkoutTransaction.deleteMany({
    where: { id: { in: transactions.map((t) => t.id) } },
  });
  await db.item.deleteMany({ where: { id: { in: created.items } } });
  await db.person.deleteMany({ where: { id: { in: created.people } } });
  await db.user.deleteMany({ where: { id: TEST_USER_ID } });
  await db.$disconnect();
});

describe("worked example 1 — simple full cycle", () => {
  it("settles the loan at return, but stock only recovers at EoD", async () => {
    const person = await makePerson("W1");
    const item = await makeItem("Example one", 10);

    await checkout(person.id, item.id, 4, "2026-09-05");
    expect(await db.$transaction((tx) => availableForUpdate(tx, item.id))).toBe(6);

    await submitCheckin({
      requestId: randomUUID(),
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 4, qtyDamaged: 0, qtyLost: 0 }],
    });

    const [line] = await lineState(person.id, item.id);
    // They owe nothing...
    expect(line?.stillOwed).toBe(0);
    // ...but the units are NOT back in stock until the EoD check passes.
    expect(line?.onLoan).toBe(4);
    expect(await db.$transaction((tx) => availableForUpdate(tx, item.id))).toBe(6);
  });
});

describe("worked example 2 — partial return with FIFO spill", () => {
  it("allocates the SETTLED amount to the earliest date, leaving the remainder later", async () => {
    const person = await makePerson("W2");
    const item = await makeItem("Example two", 20);

    await checkout(person.id, item.id, 5, "2026-09-01"); // L1
    await checkout(person.id, item.id, 3, "2026-09-04"); // L2

    await submitCheckin({
      requestId: randomUUID(),
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 6, qtyDamaged: 0, qtyLost: 0 }],
    });

    const lines = await lineState(person.id, item.id);

    // L1 fills completely, L2 takes the spill of 1.
    expect(lines[0]).toMatchObject({ due: "2026-09-01", qty: 5, pending: 5, stillOwed: 0 });
    expect(lines[1]).toMatchObject({ due: "2026-09-04", qty: 3, pending: 1, stillOwed: 2 });

    // The remainder sits on the LATER date. Allocating the other way round
    // would leave 2 outstanding against 2026-09-01 and wrongly flag them
    // overdue on 2026-09-02.
    const outstanding = await getOutstanding(person.id);
    expect(outstanding[0]?.stillOwed).toBe(2);
    expect(outstanding[0]?.dueDate).toBe("2026-09-04");
  });
});

describe("worked example 4 — damage and loss", () => {
  it("settles all three conditions but returns neither damaged nor lost to stock", async () => {
    const person = await makePerson("W4");
    const item = await makeItem("Example four", 6);

    await checkout(person.id, item.id, 3, "2026-09-10");

    await submitCheckin({
      requestId: randomUUID(),
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 1, qtyDamaged: 1, qtyLost: 1, note: "trodden on" }],
    });

    const [line] = await lineState(person.id, item.id);
    // Damaged and lost are auto-verified; only the good unit waits for EoD.
    expect(line).toMatchObject({ verified: 2, pending: 1, stillOwed: 0, onLoan: 1 });

    const after = await db.item.findUnique({
      where: { id: item.id },
      select: { totalQty: true, damagedQty: true, lostQty: true },
    });
    expect(after).toMatchObject({ totalQty: 6, damagedQty: 1, lostQty: 1 });

    // total 6 = available 3 + onLoan 1 + damaged 1 + lost 1
    const available = await db.$transaction((tx) => availableForUpdate(tx, item.id));
    expect(available).toBe(3);
    expect(6).toBe(available + 1 + 1 + 1);
  });

  it("creates ONE return line per condition, not three counters on a row", async () => {
    const person = await makePerson("W4b");
    const item = await makeItem("Example four b", 6);
    await checkout(person.id, item.id, 3, "2026-09-10");

    const { transactionId } = await submitCheckin({
      requestId: randomUUID(),
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 1, qtyDamaged: 1, qtyLost: 1 }],
    });

    const lines = await db.returnLine.findMany({
      where: { returnTransactionId: transactionId },
      select: { condition: true, qty: true, eodStatus: true },
      orderBy: { condition: "asc" },
    });

    expect(lines).toHaveLength(3);
    expect(lines.find((l) => l.condition === "GOOD")?.eodStatus).toBe("AWAITING_EOD");
    expect(lines.find((l) => l.condition === "DAMAGED")?.eodStatus).toBe("VERIFIED");
    expect(lines.find((l) => l.condition === "LOST")?.eodStatus).toBe("VERIFIED");
  });
});

describe("worked example 5 — the per-person cap (v1's server bug)", () => {
  it("caps at THIS person's share, not the item total", async () => {
    const holderA = await makePerson("W5a");
    const holderB = await makePerson("W5b");
    const item = await makeItem("Example five", 6);

    await checkout(holderA.id, item.id, 5, "2026-09-01");
    await checkout(holderB.id, item.id, 1, "2026-09-01");

    // The item has 6 out in total, but B only ever had 1.
    await expect(
      submitCheckin({
        requestId: randomUUID(),
        personId: holderB.id,
        lines: [{ itemId: item.id, qtyGood: 6, qtyDamaged: 0, qtyLost: 0 }],
      }),
    ).rejects.toThrow(/still owe 1/);

    // A's loan is untouched.
    const [aLine] = await lineState(holderA.id, item.id);
    expect(aLine?.stillOwed).toBe(5);
  });
});

describe("worked example 6 — double submit and double return", () => {
  it("returns the original transaction for a repeated requestId", async () => {
    const person = await makePerson("W6a");
    const item = await makeItem("Example six a", 10);
    await checkout(person.id, item.id, 2, "2026-09-01");

    const requestId = randomUUID();
    const first = await submitCheckin({
      requestId,
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 2, qtyDamaged: 0, qtyLost: 0 }],
    });
    const second = await submitCheckin({
      requestId,
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 2, qtyDamaged: 0, qtyLost: 0 }],
    });

    expect(second.transactionId).toBe(first.transactionId);
    expect(second.alreadyExisted).toBe(true);

    const [line] = await lineState(person.id, item.id);
    expect(line?.pending).toBe(2);
  });

  it("refuses a second genuine return while the first is still pending", async () => {
    // In v1 pending check-ins were invisible to the cap, so the same units
    // could be handed back twice and only failed later at approval.
    const person = await makePerson("W6b");
    const item = await makeItem("Example six b", 10);
    await checkout(person.id, item.id, 2, "2026-09-01");

    await submitCheckin({
      requestId: randomUUID(),
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 2, qtyDamaged: 0, qtyLost: 0 }],
    });

    await expect(
      submitCheckin({
        requestId: randomUUID(),
        personId: person.id,
        lines: [{ itemId: item.id, qtyGood: 2, qtyDamaged: 0, qtyLost: 0 }],
      }),
    ).rejects.toThrow(/still owe 0/);
  });
});

describe("worked example 7 — on-behalf return", () => {
  it("settles the owner's loan and records who handed it in", async () => {
    const owner = await makePerson("W7owner");
    const returner = await makePerson("W7returner");
    const item = await makeItem("Example seven", 10);

    await checkout(owner.id, item.id, 3, "2026-09-01");

    const { transactionId } = await submitCheckin({
      requestId: randomUUID(),
      personId: owner.id,
      returnedByPersonId: returner.id,
      lines: [{ itemId: item.id, qtyGood: 3, qtyDamaged: 0, qtyLost: 0 }],
    });

    const [ownerLine] = await lineState(owner.id, item.id);
    expect(ownerLine?.stillOwed).toBe(0);

    // The returner gains nothing and owes nothing.
    expect(await getOutstanding(returner.id)).toHaveLength(0);

    const transaction = await db.returnTransaction.findUnique({
      where: { id: transactionId },
      select: { personId: true, returnedByPersonId: true },
    });
    expect(transaction).toMatchObject({
      personId: owner.id,
      returnedByPersonId: returner.id,
    });

    const audit = await db.auditLog.findFirst({
      where: { entityId: transactionId, action: "RETURN_ON_BEHALF" },
    });
    expect(audit).not.toBeNull();
  });

  it("treats returning for YOURSELF as an ordinary return, not an on-behalf one", async () => {
    // The desk can type the loan owner's own SID into the "who is handing
    // these in" field. That is just a normal return, and recording it as
    // on-behalf would put a meaningless entry in the audit log.
    const person = await makePerson("W7self");
    const item = await makeItem("Example seven self", 10);
    await checkout(person.id, item.id, 2, "2026-09-01");

    const { transactionId } = await submitCheckin({
      requestId: randomUUID(),
      personId: person.id,
      returnedByPersonId: person.id,
      lines: [{ itemId: item.id, qtyGood: 2, qtyDamaged: 0, qtyLost: 0 }],
    });

    const transaction = await db.returnTransaction.findUnique({
      where: { id: transactionId },
      select: { returnedByPersonId: true },
    });
    expect(transaction?.returnedByPersonId).toBeNull();

    const audit = await db.auditLog.findFirst({
      where: { entityId: transactionId, action: "RETURN_ON_BEHALF" },
    });
    expect(audit).toBeNull();
  });
});

describe("allocations are recorded, not inferred", () => {
  it("writes a ReturnAllocation pointing at the specific check-out repaid", async () => {
    const person = await makePerson("ALLOC");
    const item = await makeItem("Allocation probe", 20);

    await checkout(person.id, item.id, 5, "2026-09-01");
    await checkout(person.id, item.id, 3, "2026-09-04");

    const { transactionId } = await submitCheckin({
      requestId: randomUUID(),
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 6, qtyDamaged: 0, qtyLost: 0 }],
    });

    const allocations = await db.returnAllocation.findMany({
      where: { returnLine: { returnTransactionId: transactionId } },
      select: {
        qty: true,
        checkoutLine: { select: { expectedReturnDate: true } },
      },
      orderBy: { checkoutLine: { expectedReturnDate: "asc" } },
    });

    // Two rows: 5 against the earliest line, 1 spilling onto the later one.
    expect(allocations).toHaveLength(2);
    expect(allocations[0]?.qty).toBe(5);
    expect(allocations[0]?.checkoutLine.expectedReturnDate.toISOString().slice(0, 10)).toBe(
      "2026-09-01",
    );
    expect(allocations[1]?.qty).toBe(1);
    expect(allocations[1]?.checkoutLine.expectedReturnDate.toISOString().slice(0, 10)).toBe(
      "2026-09-04",
    );
  });
});

describe("cancelling a return", () => {
  it("reverses allocations without deleting them, and reopens the loan", async () => {
    const person = await makePerson("CANCEL");
    const item = await makeItem("Cancel probe", 10);
    await checkout(person.id, item.id, 4, "2026-09-01");

    const { transactionId } = await submitCheckin({
      requestId: randomUUID(),
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 2, qtyDamaged: 1, qtyLost: 0 }],
    });

    await cancelCheckin(transactionId, "wrong person");

    const [line] = await lineState(person.id, item.id);
    // The loan is whole again.
    expect(line).toMatchObject({ qty: 4, verified: 0, pending: 0, stillOwed: 4 });

    // The damaged counter is undone too.
    const item2 = await db.item.findUnique({
      where: { id: item.id },
      select: { damagedQty: true },
    });
    expect(item2?.damagedQty).toBe(0);

    // Reversal SETS reversedAt — a deleted row cannot be audited.
    const allocations = await db.returnAllocation.findMany({
      where: { returnLine: { returnTransactionId: transactionId } },
      select: { reversedAt: true },
    });
    expect(allocations.length).toBeGreaterThan(0);
    expect(allocations.every((a) => a.reversedAt !== null)).toBe(true);
  });
});

describe("getOutstanding", () => {
  it("reports stillOwed and explains the pending part", async () => {
    const person = await makePerson("OUT");
    const item = await makeItem("Outstanding probe", 10);
    await checkout(person.id, item.id, 5, "2026-09-01");

    await submitCheckin({
      requestId: randomUUID(),
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 2, qtyDamaged: 0, qtyLost: 0 }],
    });

    const [entry] = await getOutstanding(person.id);
    expect(entry).toMatchObject({ stillOwed: 3, awaitingEod: 2 });
  });

  it("drops a person entirely once nothing is owed and nothing is pending", async () => {
    const person = await makePerson("CLEAR");
    const item = await makeItem("Clear probe", 10);
    await checkout(person.id, item.id, 1, "2026-09-01");

    await submitCheckin({
      requestId: randomUUID(),
      personId: person.id,
      lines: [{ itemId: item.id, qtyGood: 0, qtyDamaged: 0, qtyLost: 1 }],
    });

    // Lost settles immediately and is auto-verified, so nothing lingers.
    expect(await getOutstanding(person.id)).toHaveLength(0);
  });
});
