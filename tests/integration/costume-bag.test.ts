import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * A costume goes back in the bag it came out of.
 *
 * The bag is not an allocation — it is how costumes are organised, and many
 * share one. What makes it useful is that a costume is in EXACTLY ONE bag, so
 * the bag the shelving list names is provably the bag the garment came from.
 * Put it back there and the next person can find it; put it anywhere else and
 * it is lost until somebody empties every bag.
 *
 * That property is load-bearing and was not enforced. `@@unique([bagId, itemId])`
 * stopped a costume appearing twice in the same bag and allowed it in two
 * different ones, and the importer's upsert turned "this costume moved to
 * another bag" into "this costume is now in both" — at which point the shelving
 * list offers "Bag 1 or Bag 7B" and the provenance is gone.
 */

const TEST_USER_ID = "test-user-costume-bag";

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
const { confirmCollection, completeCollection } = await import("@/lib/services/collect");
const { submitReturn, getShelvingList } = await import("@/lib/services/returns");
const { getPersonDesk } = await import("@/lib/services/desk");

const SUFFIX = Date.now().toString(36);
const sid = (n: string) => `G${n}${SUFFIX}`;

const person: Record<string, string> = {};
let costume = "";
let looseProp = "";
let bagA = "";
let bagB = "";
let eventId = "";

async function makePerson(key: string) {
  const row = await db.person.create({
    data: { sid: sid(key), firstName: "Bag", surname: key, gender: "GENTS" },
  });
  person[key] = row.id;
  return row.id;
}

beforeAll(async () => {
  await db.user.upsert({
    where: { id: TEST_USER_ID },
    create: {
      id: TEST_USER_ID,
      email: `bag-${SUFFIX}@example.invalid`,
      role: "OWNER",
      genderScope: "BOTH",
      isActive: true,
    },
    update: { role: "OWNER", genderScope: "BOTH", isActive: true },
  });

  const maxC = await db.item.aggregate({ where: { type: "COSTUME" }, _max: { seq: true } });
  const maxP = await db.item.aggregate({ where: { type: "PROP" }, _max: { seq: true } });
  const c = (maxC._max.seq ?? 0) + 15_000;
  const p = (maxP._max.seq ?? 0) + 15_000;

  costume = (
    await db.item.create({
      data: { code: `C-${c}`, type: "COSTUME", seq: c, name: "Bag probe dhoti", totalQty: 5 },
    })
  ).id;
  looseProp = (
    await db.item.create({
      data: { code: `P-${p}`, type: "PROP", seq: p, name: "Bag probe prop", totalQty: 20 },
    })
  ).id;

  bagA = (await db.bag.create({ data: { label: `BA-${SUFFIX}` } })).id;
  bagB = (await db.bag.create({ data: { label: `BB-${SUFFIX}` } })).id;
  await db.bagItem.create({ data: { bagId: bagA, itemId: costume, qty: 5 } });

  eventId = (
    await db.event.create({
      data: { code: `BAG-${SUFFIX}`, name: `Bag ${SUFFIX}`, date: new Date("2026-09-02") },
    })
  ).id;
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
  await db.costumeAllocation.deleteMany({ where: { eventId } });
  await db.bagItem.deleteMany({ where: { bagId: { in: [bagA, bagB] } } });
  await db.bag.deleteMany({ where: { id: { in: [bagA, bagB] } } });
  await db.person.deleteMany({ where: { id: { in: ids } } });
  await db.event.deleteMany({ where: { id: eventId } });
  await db.item.deleteMany({ where: { id: { in: [costume, looseProp] } } });
  await db.user.deleteMany({ where: { id: TEST_USER_ID } });
  await db.$disconnect();
});

describe("one costume, one bag", () => {
  it("refuses to put the same costume in a second bag", async () => {
    /**
     * The constraint that makes the bag a provenance rather than a guess. If
     * this ever stops throwing, the shelving list starts saying "Bag A or Bag
     * B" and nobody can tell which one the garment came out of.
     */
    await expect(
      db.bagItem.create({ data: { bagId: bagB, itemId: costume, qty: 1 } }),
    ).rejects.toThrow();
  });

  it("still lets one bag hold many costumes", async () => {
    // A bag ORGANISES costumes. Many per bag is the normal case and must stay
    // possible — the constraint is on the costume, not the bag.
    const max = await db.item.aggregate({ where: { type: "COSTUME" }, _max: { seq: true } });
    const seq = (max._max.seq ?? 0) + 1;
    const second = await db.item.create({
      data: { code: `C-${seq}`, type: "COSTUME", seq, name: "Second dhoti", totalQty: 2 },
    });
    try {
      await expect(
        db.bagItem.create({ data: { bagId: bagA, itemId: second.id, qty: 2 } }),
      ).resolves.toBeTruthy();
    } finally {
      await db.bagItem.deleteMany({ where: { itemId: second.id } });
      await db.item.delete({ where: { id: second.id } });
    }
  });
});

describe("the shelving list", () => {
  it("names the bag a costume goes back into", async () => {
    await makePerson("BACK");
    await db.costumeAllocation.create({
      data: { eventId, personId: person["BACK"]!, itemId: costume },
    });

    const desk = await getPersonDesk(sid("BACK"));
    const event = desk!.due.find((e) => e.eventId === eventId)!;
    const { collectionId } = await confirmCollection({
      requestId: randomUUID(),
      personId: person["BACK"]!,
      eventId,
      boxIds: [],
      costumeAllocationIds: [event.costumes[0]!.allocationId],
      lines: [{ itemId: costume, qty: 1, boxId: null, expectedReturnDate: event.date }],
    });
    await completeCollection(collectionId);

    const { returnId } = await submitReturn({
      requestId: randomUUID(),
      personId: person["BACK"]!,
      lines: [{ itemId: costume, qtyGood: 1, qtyDamaged: 0, qtyLost: 0 }],
    });

    const shelving = await getShelvingList(returnId);
    const line = shelving!.groups.flatMap((g) => g.lines).find((l) => l.itemId === costume)!;

    /**
     * The whole point. It came out of bag A, so it goes back into bag A — and
     * because a costume is in exactly one bag, there is no "or" to guess at.
     */
    expect(line.bags).toEqual([`BA-${SUFFIX}`]);
    expect(line.boxLabel).toBeNull();
  });

  it("says so when something belongs nowhere, rather than showing nothing", async () => {
    /**
     * A loose prop in no box and no bag. The shelving list used to render an
     * empty space here, which reads as "no problem" while sending a volunteer
     * wandering. The screen now warns instead — this asserts the DATA that
     * makes the warning reachable.
     */
    await makePerson("NOWHERE");
    const { collectionId } = await confirmCollection({
      requestId: randomUUID(),
      personId: person["NOWHERE"]!,
      boxIds: [],
      costumeAllocationIds: [],
      lines: [{ itemId: looseProp, qty: 2, boxId: null, expectedReturnDate: "2026-09-02" }],
    });
    await completeCollection(collectionId);

    const { returnId } = await submitReturn({
      requestId: randomUUID(),
      personId: person["NOWHERE"]!,
      lines: [{ itemId: looseProp, qtyGood: 2, qtyDamaged: 0, qtyLost: 0 }],
    });

    const shelving = await getShelvingList(returnId);
    const line = shelving!.groups.flatMap((g) => g.lines).find((l) => l.itemId === looseProp)!;
    expect(line.bags).toEqual([]);
    expect(line.boxLabel).toBeNull();
  });
});
