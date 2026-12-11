import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Taking things back, and every way out of it.
 *
 * The quantities are the dangerous part. Three counters mean different things —
 * `verifiedReturnedQty`, `pendingReturnedQty`, and what is left — and getting
 * one wrong produces a number that is merely plausible: somebody flagged
 * overdue for items they handed back, or stock available that is in a bag on a
 * table. None of it throws.
 *
 * So these assert the counters directly as well as the screens, and they pin
 * FIFO ordering, the per-person cap, reversal-not-deletion, and the rule that a
 * return does not un-collect a box.
 */

const TEST_USER_ID = "test-user-returns";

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
const { getPersonDesk } = await import("@/lib/services/desk");
const { confirmCollection } = await import("@/lib/services/collect");
const {
  submitReturn,
  completeReturn,
  cancelReturn,
  getShelvingList,
  getOpenReturnFor,
} = await import("@/lib/services/returns");

const SUFFIX = Date.now().toString(36);
const sid = (n: string) => `R${n}${SUFFIX}`;

const person: Record<string, string> = {};
let eventA = "";
let prop = "";
let prop2 = "";

async function makePerson(key: string) {
  const row = await db.person.create({
    data: { sid: sid(key), firstName: "Return", surname: key, gender: "GENTS" },
  });
  person[key] = row.id;
  return row.id;
}

async function makeBox(key: string, leadPersonId: string, itemIds: string[], qty = 1) {
  return (
    await db.box.create({
      data: {
        eventId: eventA,
        label: `R${key}-${SUFFIX}`,
        leadPersonId,
        isPacked: true,
        items: { create: itemIds.map((itemId) => ({ itemId, plannedQty: qty })) },
      },
    })
  ).id;
}

/** Collects a person's whole event, so there is something to hand back. */
async function collectAll(key: string) {
  const desk = await getPersonDesk(sid(key));
  const event = desk!.due[0]!;
  return (
    await confirmCollection({
      requestId: randomUUID(),
      personId: person[key]!,
      eventId: eventA,
      boxIds: event.boxes.map((b) => b.boxId),
      lines: event.boxes.flatMap((b) =>
        b.lines.map((l) => ({
          itemId: l.itemId,
          qty: l.plannedQty,
          boxId: b.boxId,
          expectedReturnDate: event.date,
        })),
      ),
    })
  ).collectionId;
}

beforeAll(async () => {
  await db.user.upsert({
    where: { id: TEST_USER_ID },
    create: {
      id: TEST_USER_ID,
      email: `returns-${SUFFIX}@example.invalid`,
      role: "OWNER",
      genderScope: "BOTH",
      isActive: true,
    },
    update: { role: "OWNER", genderScope: "BOTH", isActive: true },
  });

  const max = await db.item.aggregate({ where: { type: "PROP" }, _max: { seq: true } });
  const p = (max._max.seq ?? 0) + 4000;
  const mk = async (seq: number, totalQty: number) =>
    (
      await db.item.create({
        data: { code: `P-${seq}`, type: "PROP", seq, name: `Return probe ${seq}`, totalQty },
      })
    ).id;
  prop = await mk(p, 200);
  prop2 = await mk(p + 1, 200);

  eventA = (
    await db.event.create({
      data: { code: `RET-${SUFFIX}`, name: `Returns ${SUFFIX}`, date: new Date("2026-09-02") },
    })
  ).id;

  await makeBox("01", await makePerson("01"), [prop, prop2]);
  await makeBox("02", await makePerson("02"), [prop], 5);
  await makeBox("03", await makePerson("03"), [prop], 3);
  await makeBox("04", await makePerson("04"), [prop], 2);
  await makeBox("05", await makePerson("05"), [prop]);
  await makeBox("06", await makePerson("06"), [prop], 4);
});

afterAll(async () => {
  const ids = Object.values(person);
  await db.returnTransaction.deleteMany({ where: { performedByUserId: TEST_USER_ID } });
  await db.checkoutLine.deleteMany({
    where: { transaction: { performedByUserId: TEST_USER_ID } },
  });
  await db.checkoutTransaction.deleteMany({ where: { performedByUserId: TEST_USER_ID } });
  await db.boxItem.deleteMany({ where: { box: { leadPersonId: { in: ids } } } });
  await db.box.deleteMany({ where: { leadPersonId: { in: ids } } });
  await db.person.deleteMany({ where: { id: { in: ids } } });
  await db.event.deleteMany({ where: { id: eventA } });
  await db.item.deleteMany({ where: { id: { in: [prop, prop2] } } });
  await db.user.deleteMany({ where: { id: TEST_USER_ID } });
  await db.$disconnect();
});

describe("handing a box back", () => {
  it("01 · comes back as ONE box, not loose items", async () => {
    await collectAll("01");

    const desk = await getPersonDesk(sid("01"));
    expect(desk?.held).toHaveLength(1);
    expect(desk?.held[0]?.boxId).not.toBeNull();
    expect(desk?.held[0]?.lines).toHaveLength(2);
  });

  it("01 · settling the box clears the debt", async () => {
    const group = (await getPersonDesk(sid("01")))!.held[0]!;

    await submitReturn({
      requestId: randomUUID(),
      personId: person["01"]!,
      lines: group.lines.map((line) => ({
        itemId: line.itemId,
        qtyGood: line.stillOwed,
        qtyDamaged: 0,
        qtyLost: 0,
      })),
    });

    const after = await getPersonDesk(sid("01"));
    const owed = after!.held.flatMap((g) => g.lines).reduce((n, l) => n + l.stillOwed, 0);
    expect(owed).toBe(0);
  });

  it("01 · the units are AWAITING the check, and reported as a number not a row", async () => {
    const after = await getPersonDesk(sid("01"));

    /**
     * Nothing is owed, so nothing appears under "still holding" — a row reading
     * "Box 901 · 0" under a "Return 0 items" button is one a volunteer has to
     * read, decide about and ignore on every lookup.
     */
    expect(after?.held).toHaveLength(0);

    // But the figure is still stated, or a box vanishing reads as data loss.
    expect(after?.awaitingEod).toBe(2);
  });

  it("01 · and returning does NOT make the box collectable again", async () => {
    // The sharpest rule. Stock comes back; the allocation does not, or a lead
    // is offered their group's props a second time.
    const desk = await getPersonDesk(sid("01"));
    expect(desk?.due).toHaveLength(0);
    expect(desk?.alreadyCollected).toBe(true);
  });
});

describe("the quantities move correctly", () => {
  it("02 · a partial return leaves the remainder owed", async () => {
    await collectAll("02");
    const group = (await getPersonDesk(sid("02")))!.held[0]!;
    const line = group.lines[0]!;
    expect(line.stillOwed).toBe(5);

    await submitReturn({
      requestId: randomUUID(),
      personId: person["02"]!,
      lines: [{ itemId: line.itemId, qtyGood: 2, qtyDamaged: 0, qtyLost: 0 }],
    });

    const desk = await getPersonDesk(sid("02"));
    const after = desk!.held[0]!.lines[0]!;
    expect(after.stillOwed).toBe(3);
    // Partly returned: the row stays because there is still something to chase.
    expect(desk?.awaitingEod).toBe(2);
  });

  it("02 · the cap is per person and item, and refuses more than they owe", async () => {
    const line = (await getPersonDesk(sid("02")))!.held[0]!.lines[0]!;

    await expect(
      submitReturn({
        requestId: randomUUID(),
        personId: person["02"]!,
        lines: [{ itemId: line.itemId, qtyGood: line.stillOwed + 1, qtyDamaged: 0, qtyLost: 0 }],
      }),
    ).rejects.toThrow(/still owe 3/i);
  });

  it("03 · damaged and lost settle the loan but do not return to stock", async () => {
    await collectAll("03");
    const line = (await getPersonDesk(sid("03")))!.held[0]!.lines[0]!;

    const before = await db.item.findUniqueOrThrow({
      where: { id: prop },
      select: { damagedQty: true, lostQty: true },
    });

    await submitReturn({
      requestId: randomUUID(),
      personId: person["03"]!,
      lines: [{ itemId: prop, qtyGood: 1, qtyDamaged: 1, qtyLost: 1, note: "trodden on" }],
    });

    const item = await db.item.findUniqueOrThrow({
      where: { id: prop },
      select: { damagedQty: true, lostQty: true },
    });
    expect(item.damagedQty).toBe(before.damagedQty + 1);
    expect(item.lostQty).toBe(before.lostQty + 1);

    // All three settled the debt, so nothing is owed and the row is gone.
    const desk = await getPersonDesk(sid("03"));
    expect(line.stillOwed).toBe(3);
    expect(desk?.held).toHaveLength(0);

    // Damaged and lost need no shelf count, so they skip the end-of-day queue.
    // Only the GOOD unit is waiting.
    expect(desk?.awaitingEod).toBe(1);
  });

  it("04 · a return records WHICH check-out it repays", async () => {
    await collectAll("04");
    await submitReturn({
      requestId: randomUUID(),
      personId: person["04"]!,
      lines: [{ itemId: prop, qtyGood: 2, qtyDamaged: 0, qtyLost: 0 }],
    });

    const allocations = await db.returnAllocation.findMany({
      where: { returnLine: { returnTransaction: { personId: person["04"]! } } },
      select: { qty: true, checkoutLineId: true },
    });
    expect(allocations).toHaveLength(1);
    expect(allocations[0]?.qty).toBe(2);

    // And it points at a line that person actually holds.
    const line = await db.checkoutLine.findUniqueOrThrow({
      where: { id: allocations[0]!.checkoutLineId },
      select: { personId: true },
    });
    expect(line.personId).toBe(person["04"]!);
  });
});

describe("FIFO, by earliest deadline", () => {
  it("settles the soonest deadline first, leaving the remainder on later ones", async () => {
    /**
     * Two loans of the same prop, different deadlines. Returning less than the
     * total must clear the EARLIER one — allocating the other way round leaves
     * somebody flagged overdue for items they have handed back, which is the
     * production bug this ordering exists to prevent.
     */
    const p = await makePerson("07");

    const early = await db.checkoutTransaction.create({
      data: {
        requestId: randomUUID(),
        personId: p,
        performedByUserId: TEST_USER_ID,
        status: "COMPLETED",
        lines: {
          create: [
            { personId: p, itemId: prop, qty: 2, expectedReturnDate: new Date("2026-09-02") },
          ],
        },
      },
      select: { id: true, lines: { select: { id: true } } },
    });
    const late = await db.checkoutTransaction.create({
      data: {
        requestId: randomUUID(),
        personId: p,
        performedByUserId: TEST_USER_ID,
        status: "COMPLETED",
        lines: {
          create: [
            { personId: p, itemId: prop, qty: 2, expectedReturnDate: new Date("2026-09-05") },
          ],
        },
      },
      select: { id: true, lines: { select: { id: true } } },
    });

    await submitReturn({
      requestId: randomUUID(),
      personId: p,
      lines: [{ itemId: prop, qtyGood: 2, qtyDamaged: 0, qtyLost: 0 }],
    });

    const earlyLine = await db.checkoutLine.findUniqueOrThrow({
      where: { id: early.lines[0]!.id },
      select: { pendingReturnedQty: true },
    });
    const lateLine = await db.checkoutLine.findUniqueOrThrow({
      where: { id: late.lines[0]!.id },
      select: { pendingReturnedQty: true },
    });

    expect(earlyLine.pendingReturnedQty).toBe(2);
    expect(lateLine.pendingReturnedQty).toBe(0);
  });
});

describe("idempotency", () => {
  it("05 · the same requestId never settles twice", async () => {
    await collectAll("05");
    const requestId = randomUUID();
    const input = {
      requestId,
      personId: person["05"]!,
      lines: [{ itemId: prop, qtyGood: 1, qtyDamaged: 0, qtyLost: 0 }],
    };

    const first = await submitReturn(input);
    const second = await submitReturn(input);

    expect(second.returnId).toBe(first.returnId);
    expect(second.alreadyExisted).toBe(true);
    expect(
      await db.returnTransaction.count({ where: { personId: person["05"]! } }),
    ).toBe(1);
  });
});

describe("the cancellation matrix", () => {
  it("AWAITING_DROPOFF · reopens the loan and reverses, never deletes", async () => {
    await collectAll("06");
    const owedBefore = (await getPersonDesk(sid("06")))!.held[0]!.lines[0]!.stillOwed;

    const { returnId } = await submitReturn({
      requestId: randomUUID(),
      personId: person["06"]!,
      lines: [{ itemId: prop, qtyGood: 4, qtyDamaged: 0, qtyLost: 0 }],
    });
    // Nothing owed, so nothing to chase them for.
    expect((await getPersonDesk(sid("06")))?.held).toHaveLength(0);

    await cancelReturn(returnId, "wrong person");

    // They owe it again, and the row is back with it.
    expect((await getPersonDesk(sid("06")))!.held[0]!.lines[0]!.stillOwed).toBe(owedBefore);

    // The allocation is REVERSED, not gone: a deleted row cannot be audited.
    const allocations = await db.returnAllocation.findMany({
      where: { returnLine: { returnTransactionId: returnId } },
      select: { reversedAt: true, reversedByUserId: true },
    });
    expect(allocations.length).toBeGreaterThan(0);
    expect(allocations.every((a) => a.reversedAt !== null)).toBe(true);
    expect(allocations.every((a) => a.reversedByUserId === TEST_USER_ID)).toBe(true);
  });

  it("AWAITING_DROPOFF · a cancel takes damaged and lost back off the item", async () => {
    const before = await db.item.findUniqueOrThrow({
      where: { id: prop2 },
      select: { damagedQty: true, lostQty: true },
    });

    const p = await makePerson("08");
    await db.checkoutTransaction.create({
      data: {
        requestId: randomUUID(),
        personId: p,
        performedByUserId: TEST_USER_ID,
        status: "COMPLETED",
        lines: {
          create: [
            { personId: p, itemId: prop2, qty: 2, expectedReturnDate: new Date("2026-09-02") },
          ],
        },
      },
    });

    const { returnId } = await submitReturn({
      requestId: randomUUID(),
      personId: p,
      lines: [{ itemId: prop2, qtyGood: 0, qtyDamaged: 1, qtyLost: 1, note: "crushed" }],
    });

    const during = await db.item.findUniqueOrThrow({
      where: { id: prop2 },
      select: { damagedQty: true, lostQty: true },
    });
    expect(during.damagedQty).toBe(before.damagedQty + 1);

    await cancelReturn(returnId, "miscounted");

    // Those units were written off on the strength of a return that no longer
    // stands, so the write-off comes back too.
    const after = await db.item.findUniqueOrThrow({
      where: { id: prop2 },
      select: { damagedQty: true, lostQty: true },
    });
    expect(after.damagedQty).toBe(before.damagedQty);
    expect(after.lostQty).toBe(before.lostQty);
  });

  it("AWAITING_DROPOFF · a cancel does NOT un-collect the box", async () => {
    // The box genuinely went out. Cancelling the return puts the debt back, not
    // the allocation — otherwise the lead is offered their props again.
    const desk = await getPersonDesk(sid("06"));
    expect(desk?.due).toHaveLength(0);
    expect(desk?.alreadyCollected).toBe(true);
  });

  it("COMPLETED · refuses, both ways", async () => {
    const { returnId } = await submitReturn({
      requestId: randomUUID(),
      personId: person["06"]!,
      lines: [{ itemId: prop, qtyGood: 1, qtyDamaged: 0, qtyLost: 0 }],
    });
    await completeReturn(returnId);

    await expect(cancelReturn(returnId, "too late")).rejects.toThrow(/already completed/i);
    await expect(completeReturn(returnId)).rejects.toThrow(/already completed/i);
  });
});

describe("two desks settling the same return", () => {
  it("concurrent cancels cannot both reverse the allocations", async () => {
    const p = await makePerson("20");
    await db.checkoutTransaction.create({
      data: {
        requestId: randomUUID(),
        personId: p,
        performedByUserId: TEST_USER_ID,
        status: "COMPLETED",
        lines: {
          create: [
            { personId: p, itemId: prop, qty: 3, expectedReturnDate: new Date("2026-09-02") },
          ],
        },
      },
    });
    const { returnId } = await submitReturn({
      requestId: randomUUID(),
      personId: p,
      lines: [{ itemId: prop, qtyGood: 3, qtyDamaged: 0, qtyLost: 0 }],
    });

    const results = await Promise.allSettled([
      cancelReturn(returnId, "one"),
      cancelReturn(returnId, "two"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);

    // Reversed once. Twice would drive the pending counter negative and put
    // the debt back twice over.
    const line = await db.checkoutLine.findFirstOrThrow({
      where: { personId: p, itemId: prop },
      select: { pendingReturnedQty: true, qty: true, verifiedReturnedQty: true },
    });
    expect(line.pendingReturnedQty).toBe(0);
    expect(line.qty - line.verifiedReturnedQty - line.pendingReturnedQty).toBe(3);
  });

  it("a complete racing a cancel cannot both land", async () => {
    const p = await makePerson("21");
    await db.checkoutTransaction.create({
      data: {
        requestId: randomUUID(),
        personId: p,
        performedByUserId: TEST_USER_ID,
        status: "COMPLETED",
        lines: {
          create: [
            { personId: p, itemId: prop, qty: 1, expectedReturnDate: new Date("2026-09-02") },
          ],
        },
      },
    });
    const { returnId } = await submitReturn({
      requestId: randomUUID(),
      personId: p,
      lines: [{ itemId: prop, qtyGood: 1, qtyDamaged: 0, qtyLost: 0 }],
    });

    const results = await Promise.allSettled([
      completeReturn(returnId),
      cancelReturn(returnId, "raced"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });
});

describe("an abandoned return is findable", () => {
  it("the next lookup offers it rather than settling the same units twice", async () => {
    const p = await makePerson("09");
    await db.checkoutTransaction.create({
      data: {
        requestId: randomUUID(),
        personId: p,
        performedByUserId: TEST_USER_ID,
        status: "COMPLETED",
        lines: {
          create: [
            { personId: p, itemId: prop, qty: 1, expectedReturnDate: new Date("2026-09-02") },
          ],
        },
      },
    });

    const { returnId } = await submitReturn({
      requestId: randomUUID(),
      personId: p,
      lines: [{ itemId: prop, qtyGood: 1, qtyDamaged: 0, qtyLost: 0 }],
    });

    const open = await getOpenReturnFor(p);
    expect(open?.returnId).toBe(returnId);
    expect(open?.status).toBe("AWAITING_DROPOFF");

    await completeReturn(returnId);
    expect(await getOpenReturnFor(p)).toBeNull();
  });
});

describe("the shelving list", () => {
  it("groups a box into one stop and says where it goes back", async () => {
    const p = await makePerson("10");
    const boxId = await makeBox("10", p, [prop, prop2]);

    const desk = await getPersonDesk(sid("10"));
    const event = desk!.due[0]!;
    await confirmCollection({
      requestId: randomUUID(),
      personId: p,
      eventId: eventA,
      boxIds: [boxId],
      lines: event.boxes[0]!.lines.map((l) => ({
        itemId: l.itemId,
        qty: l.plannedQty,
        boxId,
        expectedReturnDate: event.date,
      })),
    });

    const held = (await getPersonDesk(sid("10")))!.held[0]!;
    const { returnId } = await submitReturn({
      requestId: randomUUID(),
      personId: p,
      lines: held.lines.map((line) => ({
        itemId: line.itemId,
        qtyGood: line.stillOwed,
        qtyDamaged: 0,
        qtyLost: 0,
      })),
    });

    const list = await getShelvingList(returnId);
    expect(list?.groups).toHaveLength(1);
    expect(list?.groups[0]?.boxId).toBe(boxId);
    expect(list?.groups[0]?.lines).toHaveLength(2);
    expect(list?.totalUnits).toBe(2);
  });
});
