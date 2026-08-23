import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Check-out, exercised through the REAL service.
 *
 * `@/lib/auth` is mocked so `requireUser` finds a session; everything below it
 * — capability checks, gender scoping, row locking, availability, audit — runs
 * for real against the Neon test branch.
 *
 * Covers scenario S9 from docs/19-delivery-plan.md (concurrent check-out of the
 * last unit), plus the idempotency and all-or-nothing guarantees.
 */

const TEST_USER_ID = "test-user-checkout";

vi.mock("@/lib/auth", () => ({
  auth: async () => ({ user: { id: TEST_USER_ID } }),
  signIn: async () => undefined,
  signOut: async () => undefined,
  handlers: {},
}));

const { db } = await import("@/lib/db");
const { confirmCheckout, completeCheckout, cancelCheckout, getPickList } = await import(
  "@/lib/services/checkout"
);
const { availableForUpdate } = await import("@/lib/quantities");

const SUFFIX = Date.now().toString(36);
const ids = {
  gentsPerson: "",
  ladiesPerson: "",
  scarce: "",
  plentiful: "",
};
const createdTransactions: string[] = [];

beforeAll(async () => {
  await db.user.upsert({
    where: { id: TEST_USER_ID },
    create: {
      id: TEST_USER_ID,
      email: `checkout-test-${SUFFIX}@example.invalid`,
      role: "OWNER",
      genderScope: "BOTH",
      isActive: true,
    },
    update: { role: "OWNER", genderScope: "BOTH", isActive: true },
  });

  const gents = await db.person.create({
    data: { sid: `T-G-${SUFFIX}`, firstName: "Test", surname: "Gents", gender: "GENTS" },
  });
  const ladies = await db.person.create({
    data: { sid: `T-L-${SUFFIX}`, firstName: "Test", surname: "Ladies", gender: "LADIES" },
  });
  ids.gentsPerson = gents.id;
  ids.ladiesPerson = ladies.id;

  const maxProp = await db.item.aggregate({ where: { type: "PROP" }, _max: { seq: true } });
  const base = (maxProp._max.seq ?? 0) + 1000;

  const scarce = await db.item.create({
    data: { code: `P-${base}`, type: "PROP", seq: base, name: "Scarce probe", totalQty: 1, origin: "LONDON" },
  });
  const plentiful = await db.item.create({
    data: { code: `P-${base + 1}`, type: "PROP", seq: base + 1, name: "Plentiful probe", totalQty: 50, origin: "LONDON" },
  });
  ids.scarce = scarce.id;
  ids.plentiful = plentiful.id;
});

afterAll(async () => {
  await db.checkoutLine.deleteMany({ where: { transactionId: { in: createdTransactions } } });
  await db.checkoutTransaction.deleteMany({ where: { id: { in: createdTransactions } } });
  await db.item.deleteMany({ where: { id: { in: [ids.scarce, ids.plentiful] } } });
  await db.person.deleteMany({ where: { id: { in: [ids.gentsPerson, ids.ladiesPerson] } } });
  await db.user.deleteMany({ where: { id: TEST_USER_ID } });
  await db.$disconnect();
});

const line = (itemId: string, qty: number) => ({
  itemId,
  qty,
  expectedReturnDate: "2026-09-30",
});

describe("confirmCheckout", () => {
  it("commits stock at confirmation, before handover", async () => {
    const before = await db.$transaction((tx) => availableForUpdate(tx, ids.plentiful));

    const result = await confirmCheckout({
      requestId: randomUUID(),
      personId: ids.gentsPerson,
      lines: [line(ids.plentiful, 4)],
    });
    createdTransactions.push(result.transactionId);

    const after = await db.$transaction((tx) => availableForUpdate(tx, ids.plentiful));

    // AWAITING_HANDOVER already counts against stock: otherwise a second desk
    // could promise the same units while the volunteer walks to the rack.
    expect(after).toBe(before - 4);

    const transaction = await db.checkoutTransaction.findUnique({
      where: { id: result.transactionId },
      select: { status: true },
    });
    expect(transaction?.status).toBe("AWAITING_HANDOVER");
  });

  it("is idempotent — the same requestId never books twice", async () => {
    const requestId = randomUUID();
    const before = await db.$transaction((tx) => availableForUpdate(tx, ids.plentiful));

    const first = await confirmCheckout({
      requestId,
      personId: ids.gentsPerson,
      lines: [line(ids.plentiful, 2)],
    });
    createdTransactions.push(first.transactionId);

    // A double-tap, or a retry after a dropped response on tent wifi.
    const second = await confirmCheckout({
      requestId,
      personId: ids.gentsPerson,
      lines: [line(ids.plentiful, 2)],
    });

    expect(second.transactionId).toBe(first.transactionId);
    expect(second.alreadyExisted).toBe(true);

    const after = await db.$transaction((tx) => availableForUpdate(tx, ids.plentiful));
    expect(after).toBe(before - 2);
  });

  it("refuses the WHOLE transaction when one line is short", async () => {
    const before = await db.$transaction((tx) => availableForUpdate(tx, ids.plentiful));

    await expect(
      confirmCheckout({
        requestId: randomUUID(),
        personId: ids.gentsPerson,
        // The second line asks for far more of the scarce item than exists.
        lines: [line(ids.plentiful, 1), line(ids.scarce, 99)],
      }),
    ).rejects.toThrow(/only \d+ available/);

    // All-or-nothing: the good line must not have been written either, or the
    // volunteer walks off with a pick-list that does not match what is reserved.
    const after = await db.$transaction((tx) => availableForUpdate(tx, ids.plentiful));
    expect(after).toBe(before);
  });

  it("names the item and the true figure when stock is short", async () => {
    await expect(
      confirmCheckout({
        requestId: randomUUID(),
        personId: ids.gentsPerson,
        lines: [line(ids.scarce, 5)],
      }),
    ).rejects.toThrow(/Scarce probe/);
  });

  it("merges duplicate lines for the same item rather than checking each alone", async () => {
    // Two lines of 1 against a stock of 1 would each pass individually.
    await expect(
      confirmCheckout({
        requestId: randomUUID(),
        personId: ids.gentsPerson,
        lines: [line(ids.scarce, 1), line(ids.scarce, 1)],
      }),
    ).rejects.toThrow(/only 1 available, 2 requested/);
  });

  it("rejects an empty basket", async () => {
    await expect(
      confirmCheckout({
        requestId: randomUUID(),
        personId: ids.gentsPerson,
        lines: [],
      }),
    ).rejects.toThrow();
  });
});

describe("concurrency — S9", () => {
  it("lets exactly ONE of two simultaneous desks take the last unit", async () => {
    const available = await db.$transaction((tx) => availableForUpdate(tx, ids.scarce));
    expect(available).toBe(1);

    const attempt = () =>
      confirmCheckout({
        requestId: randomUUID(),
        personId: ids.gentsPerson,
        lines: [line(ids.scarce, 1)],
      })
        .then((result) => {
          createdTransactions.push(result.transactionId);
          return "ok" as const;
        })
        .catch(() => "refused" as const);

    const [a, b] = await Promise.all([attempt(), attempt()]);
    const outcomes = [a, b];

    // Without the row lock both would read available=1 and both would succeed,
    // leaving stock at -1.
    expect(outcomes.filter((o) => o === "ok")).toHaveLength(1);
    expect(outcomes.filter((o) => o === "refused")).toHaveLength(1);

    const after = await db.$transaction((tx) => availableForUpdate(tx, ids.scarce));
    expect(after).toBe(0);
  });
});

describe("pick list", () => {
  it("tells the volunteer which box or bag to open", async () => {
    /**
     * The ONLY navigation the app now offers. Shelf locations are gone, so a
     * pick-list line without a container is a line nobody can act on — this is
     * the assertion that stops that regressing.
     */
    await db.item.update({ where: { id: ids.scarce }, data: { totalQty: 20 } });

    const bag = await db.bag.create({ data: { label: `T-${randomUUID().slice(0, 6)}` } });
    await db.bagItem.create({ data: { bagId: bag.id, itemId: ids.scarce, qty: 5 } });

    const result = await confirmCheckout({
      requestId: randomUUID(),
      personId: ids.gentsPerson,
      lines: [line(ids.plentiful, 1), line(ids.scarce, 1)],
    });
    createdTransactions.push(result.transactionId);

    const pickList = await getPickList(result.transactionId);
    const scarce = pickList?.lines.find((l) => l.itemId === ids.scarce);
    const plentiful = pickList?.lines.find((l) => l.itemId === ids.plentiful);

    expect(scarce?.bags).toEqual([bag.label]);
    // In no container at all is a real state, and must read as empty rather
    // than as a missing field.
    expect(plentiful?.bags).toEqual([]);
    expect(plentiful?.boxes).toEqual([]);

    await db.bagItem.deleteMany({ where: { bagId: bag.id } });
    await db.bag.delete({ where: { id: bag.id } });
  });
});

describe("lifecycle", () => {
  it("completes, and refuses to complete twice", async () => {
    const result = await confirmCheckout({
      requestId: randomUUID(),
      personId: ids.gentsPerson,
      lines: [line(ids.plentiful, 1)],
    });
    createdTransactions.push(result.transactionId);

    await completeCheckout(result.transactionId);

    // A stale second tab must not re-decide a finished transaction.
    await expect(completeCheckout(result.transactionId)).rejects.toThrow(/already completed/);
  });

  it("cancelling RELEASES the stock", async () => {
    const before = await db.$transaction((tx) => availableForUpdate(tx, ids.plentiful));

    const result = await confirmCheckout({
      requestId: randomUUID(),
      personId: ids.gentsPerson,
      lines: [line(ids.plentiful, 3)],
    });
    createdTransactions.push(result.transactionId);

    expect(await db.$transaction((tx) => availableForUpdate(tx, ids.plentiful))).toBe(
      before - 3,
    );

    await cancelCheckout(result.transactionId, "item not on the shelf");

    // Otherwise the system believes stock is out that nobody is holding.
    expect(await db.$transaction((tx) => availableForUpdate(tx, ids.plentiful))).toBe(before);
  });

  it("cannot cancel a completed check-out", async () => {
    const result = await confirmCheckout({
      requestId: randomUUID(),
      personId: ids.gentsPerson,
      lines: [line(ids.plentiful, 1)],
    });
    createdTransactions.push(result.transactionId);

    await completeCheckout(result.transactionId);
    await expect(cancelCheckout(result.transactionId, "changed mind")).rejects.toThrow(
      /already completed/,
    );
  });
});

describe("audit", () => {
  it("records a confirmation in the same transaction as the write", async () => {
    const requestId = randomUUID();
    const result = await confirmCheckout({
      requestId,
      personId: ids.gentsPerson,
      lines: [line(ids.plentiful, 1)],
    });
    createdTransactions.push(result.transactionId);

    const entry = await db.auditLog.findFirst({
      where: { entityId: result.transactionId, action: "CHECKOUT_CONFIRMED" },
      select: { subjectPersonSid: true, actorUserId: true, requestId: true },
    });

    expect(entry).not.toBeNull();
    expect(entry?.actorUserId).toBe(TEST_USER_ID);
    expect(entry?.requestId).toBe(requestId);
    expect(entry?.subjectPersonSid).toBe(`T-G-${SUFFIX}`);
  });
});
