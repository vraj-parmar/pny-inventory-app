import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Collecting, and every way out of it.
 *
 * The desk screen is a to-do list whose single rule is that a thing appears
 * while it is still owed and vanishes the moment it is handed over. That rule
 * is easy to break somewhere nobody looks — a filter on a read path, a
 * container nothing marks collected, a cancel that releases stock but not the
 * box — so each scenario asserts the shape BEFORE and AFTER, because staleness
 * is invisible in a single snapshot.
 *
 * The cancellation matrix is the second half. Cancel must work at every stage
 * with the right consequences, and the wrong consequences are silent: a box
 * left claimed simply disappears from the desk forever.
 *
 * Real services, real database, real gender scoping. Only `@/lib/auth` is
 * mocked, exactly as the other integration tests do it.
 */

const TEST_USER_ID = "test-user-collect";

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
const {
  confirmCollection,
  completeCollection,
  cancelCollection,
  getFetchList,
  getOpenCollectionFor,
} = await import("@/lib/services/collect");

const SUFFIX = Date.now().toString(36);
const sid = (n: string) => `T${n}${SUFFIX}`;

const person: Record<string, string> = {};
const box: Record<string, string> = {};
let eventA = "";
let eventB = "";
let prop = "";
let prop2 = "";
let scarce = "";
let lastUnit = "";
let costume = "";

async function makePerson(key: string, gender: "GENTS" | "LADIES" = "GENTS") {
  const row = await db.person.create({
    data: { sid: sid(key), firstName: "Collect", surname: key, gender },
  });
  person[key] = row.id;
  return row.id;
}

async function makeBox(key: string, eventId: string, leadPersonId: string, itemIds: string[]) {
  const row = await db.box.create({
    data: {
      eventId,
      label: `C${key}-${SUFFIX}`,
      leadPersonId,
      groupName: `Group ${key}`,
      isPacked: true,
      items: { create: itemIds.map((itemId) => ({ itemId, plannedQty: 1 })) },
    },
  });
  box[key] = row.id;
  return row.id;
}

/** Collects exactly what is due for one event, the way the screen does. */
async function collect(key: string, eventId: string) {
  const desk = await getPersonDesk(sid(key));
  const event = desk?.due.find((e) => e.eventId === eventId);
  if (!event) throw new Error(`scenario ${key}: nothing due for that event`);

  const result = await confirmCollection({
    requestId: randomUUID(),
    personId: person[key]!,
    eventId,
    boxIds: event.boxes.map((b) => b.boxId),
    costumeAllocationIds: event.costumes.map((c) => c.allocationId),
    lines: [
      ...event.boxes.flatMap((b) =>
        b.lines.map((l) => ({
          itemId: l.itemId,
          qty: l.plannedQty,
          boxId: b.boxId,
          expectedReturnDate: event.date,
        })),
      ),
      ...event.costumes.map((c) => ({
        itemId: c.itemId,
        qty: 1,
        boxId: null,
        expectedReturnDate: event.date,
      })),
    ],
  });
  return result.collectionId;
}

beforeAll(async () => {
  await db.user.upsert({
    where: { id: TEST_USER_ID },
    create: {
      id: TEST_USER_ID,
      email: `collect-${SUFFIX}@example.invalid`,
      role: "OWNER",
      genderScope: "BOTH",
      isActive: true,
    },
    update: { role: "OWNER", genderScope: "BOTH", isActive: true },
  });

  const maxP = await db.item.aggregate({ where: { type: "PROP" }, _max: { seq: true } });
  const maxC = await db.item.aggregate({ where: { type: "COSTUME" }, _max: { seq: true } });
  const p = (maxP._max.seq ?? 0) + 3000;
  const c = (maxC._max.seq ?? 0) + 3000;

  const mk = async (code: string, type: "PROP" | "COSTUME", seq: number, totalQty: number) =>
    (await db.item.create({ data: { code, type, seq, name: `Probe ${code}`, totalQty } })).id;

  prop = await mk(`P-${p}`, "PROP", p, 100);
  prop2 = await mk(`P-${p + 1}`, "PROP", p + 1, 100);
  scarce = await mk(`P-${p + 2}`, "PROP", p + 2, 1);
  lastUnit = await mk(`P-${p + 3}`, "PROP", p + 3, 1);
  costume = await mk(`C-${c}`, "COSTUME", c, 100);

  const mkEvent = async (code: string, date: string) =>
    (
      await db.event.create({
        data: { code: `${code}-${SUFFIX}`, name: `${code} ${SUFFIX}`, date: new Date(date) },
      })
    ).id;
  eventA = await mkEvent("COL-A", "2026-09-02");
  eventB = await mkEvent("COL-B", "2026-09-05");

  await makeBox("01", eventA, await makePerson("01"), [prop, prop2]);

  const p02 = await makePerson("02");
  await db.costumeAllocation.create({
    data: { eventId: eventA, personId: p02, itemId: costume },
  });

  await makeBox("03", eventA, await makePerson("03"), [prop]);
  await makeBox("04", eventA, await makePerson("04"), [prop]);
  await makeBox("05", eventA, await makePerson("05"), [prop]);

  const p06 = await makePerson("06");
  await makeBox("06a", eventA, p06, [prop]);
  await makeBox("06b", eventB, p06, [prop]);

  await makePerson("07", "LADIES");
  await makeBox("08", eventA, await makePerson("08"), [scarce]);
  await makeBox("09", eventA, await makePerson("09"), [scarce]);
  await makeBox("30", eventA, await makePerson("30"), [lastUnit]);
});

afterAll(async () => {
  const ids = Object.values(person);
  // Scoped to this actor and prefix, so a run that failed halfway cannot wedge
  // every run after it.
  await db.returnTransaction.deleteMany({ where: { performedByUserId: TEST_USER_ID } });
  await db.checkoutLine.deleteMany({
    where: { transaction: { performedByUserId: TEST_USER_ID } },
  });
  await db.checkoutTransaction.deleteMany({ where: { performedByUserId: TEST_USER_ID } });

  const stale = await db.person.findMany({ where: { sid: { startsWith: "T" } }, select: { id: true } });
  const all = [...new Set([...ids, ...stale.map((r) => r.id)])];
  await db.costumeAllocation.deleteMany({ where: { personId: { in: all } } });
  await db.boxItem.deleteMany({ where: { box: { leadPersonId: { in: all } } } });
  await db.box.deleteMany({ where: { leadPersonId: { in: all } } });
  await db.person.deleteMany({ where: { id: { in: all } } });
  await db.event.deleteMany({ where: { id: { in: [eventA, eventB] } } });
  await db.item.deleteMany({ where: { id: { in: [prop, prop2, scarce, lastUnit, costume] } } });
  await db.user.deleteMany({ where: { id: TEST_USER_ID } });
  await db.$disconnect();
});

describe("what the desk shows", () => {
  it("01 · a box, with its contents", async () => {
    const desk = await getPersonDesk(sid("01"));
    expect(desk?.due).toHaveLength(1);
    expect(desk?.due[0]?.boxes[0]?.lines).toHaveLength(2);
    expect(desk?.held).toHaveLength(0);
  });

  it("02 · a costume carries its allocation id, or nothing can settle it", async () => {
    const desk = await getPersonDesk(sid("02"));
    expect(desk?.due[0]?.costumes[0]?.allocationId).toBeTruthy();
  });

  it("07 · out of scope is indistinguishable from not existing", async () => {
    await db.user.update({ where: { id: TEST_USER_ID }, data: { genderScope: "GENTS" } });
    try {
      expect(await getPersonDesk(sid("07"))).toBeNull();
      expect(await getPersonDesk("no-such-sid")).toBeNull();
    } finally {
      await db.user.update({ where: { id: TEST_USER_ID }, data: { genderScope: "BOTH" } });
    }
  });
});

describe("collecting removes it from the screen", () => {
  it("01 · the box goes, and its event with it", async () => {
    expect((await getPersonDesk(sid("01")))?.due).toHaveLength(1);

    await collect("01", eventA);

    const after = await getPersonDesk(sid("01"));
    expect(after?.due).toHaveLength(0);
    // Empty because SERVED, not because nothing was ever theirs. Saying the
    // wrong one sends a volunteer hunting for a box that is in somebody's arms.
    expect(after?.alreadyCollected).toBe(true);
    // And it is now owed back.
    expect(after?.held).toHaveLength(1);
    expect(after?.held[0]?.boxLabel).toBeTruthy();
  });

  it("06 · collecting one day leaves the other alone", async () => {
    await collect("06", eventA);
    const after = await getPersonDesk(sid("06"));
    expect(after?.due.map((e) => e.eventId)).toEqual([eventB]);
  });

  it("the fetch list names only the box for that day", async () => {
    // 06 leads a group on both days and the same prop is in both boxes.
    const open = await getOpenCollectionFor(person["06"]!);
    const line = open!.groups.flatMap((g) => g.lines).find((l) => l.itemId === prop)!;
    expect(line.boxes).toHaveLength(1);
    expect(line.boxes[0]).toBe(box["06a"] ? (await db.box.findUnique({ where: { id: box["06a"]! }, select: { label: true } }))!.label : "");
  });
});

describe("two desks, one box", () => {
  it("03 · the second is refused, and books nothing", async () => {
    // Both volunteers looked the person up before either pressed confirm.
    const deskOne = await getPersonDesk(sid("03"));
    const deskTwo = await getPersonDesk(sid("03"));
    const target = deskOne!.due[0]!.boxes[0]!;
    expect(deskTwo!.due[0]!.boxes[0]!.boxId).toBe(target.boxId);

    await collect("03", eventA);

    await expect(
      confirmCollection({
        requestId: randomUUID(),
        personId: person["03"]!,
        eventId: eventA,
        boxIds: [target.boxId],
        lines: target.lines.map((l) => ({
          itemId: l.itemId,
          qty: l.plannedQty,
          boxId: target.boxId,
          expectedReturnDate: "2026-09-02",
        })),
      }),
    ).rejects.toThrow(/already been collected/i);

    expect(await db.checkoutTransaction.count({ where: { personId: person["03"]! } })).toBe(1);
  });

  it("04 · concurrent confirms cannot both win", async () => {
    const desk = await getPersonDesk(sid("04"));
    const target = desk!.due[0]!.boxes[0]!;
    const lines = target.lines.map((l) => ({
      itemId: l.itemId,
      qty: l.plannedQty,
      boxId: target.boxId,
      expectedReturnDate: "2026-09-02",
    }));

    const attempt = () =>
      confirmCollection({
        requestId: randomUUID(),
        personId: person["04"]!,
        eventId: eventA,
        boxIds: [target.boxId],
        lines,
      });

    const results = await Promise.allSettled([attempt(), attempt()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(
      await db.box.count({ where: { id: target.boxId, collectedAt: { not: null } } }),
    ).toBe(1);
  });

  it("30 · the desk that loses is told the box went, not that stock ran out", async () => {
    // The box holds the item's ONLY unit, so the winner takes all the stock.
    // The loser waited on the item locks; had stock been checked before the
    // box, it would read "only 0 available" and send the volunteer hunting
    // for a stock problem that does not exist.
    const desk = await getPersonDesk(sid("30"));
    const target = desk!.due[0]!.boxes[0]!;
    const attempt = () =>
      confirmCollection({
        requestId: randomUUID(),
        personId: person["30"]!,
        eventId: eventA,
        boxIds: [target.boxId],
        lines: target.lines.map((l) => ({
          itemId: l.itemId,
          qty: l.plannedQty,
          boxId: target.boxId,
          expectedReturnDate: "2026-09-02",
        })),
      });

    const results = await Promise.allSettled([attempt(), attempt()]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);

    const rejected = results.find((r) => r.status === "rejected");
    expect((rejected as PromiseRejectedResult).reason.message).toMatch(/already been collected/);
  });

  it("08/09 · two boxes cannot share the last unit of a scarce prop", async () => {
    // Separate boxes, separate people, one unit of stock between them.
    const deskEight = await getPersonDesk(sid("08"));
    const deskNine = await getPersonDesk(sid("09"));
    const boxEight = deskEight!.due[0]!.boxes[0]!;
    const boxNine = deskNine!.due[0]!.boxes[0]!;

    await confirmCollection({
      requestId: randomUUID(),
      personId: person["08"]!,
      eventId: eventA,
      boxIds: [boxEight.boxId],
      lines: [
        { itemId: scarce, qty: 1, boxId: boxEight.boxId, expectedReturnDate: "2026-09-02" },
      ],
    });

    await expect(
      confirmCollection({
        requestId: randomUUID(),
        personId: person["09"]!,
        eventId: eventA,
        boxIds: [boxNine.boxId],
        lines: [
          { itemId: scarce, qty: 1, boxId: boxNine.boxId, expectedReturnDate: "2026-09-02" },
        ],
      }),
    ).rejects.toThrow(/only 0 available/i);

    // The refusal must not have claimed the box on its way out.
    expect(
      await db.box.count({ where: { id: boxNine.boxId, collectedAt: null } }),
    ).toBe(1);
  });
});

describe("idempotency", () => {
  it("05 · the same requestId never books twice", async () => {
    const desk = await getPersonDesk(sid("05"));
    const target = desk!.due[0]!.boxes[0]!;
    const requestId = randomUUID();
    const input = {
      requestId,
      personId: person["05"]!,
      eventId: eventA,
      boxIds: [target.boxId],
      lines: target.lines.map((l) => ({
        itemId: l.itemId,
        qty: l.plannedQty,
        boxId: target.boxId,
        expectedReturnDate: "2026-09-02",
      })),
    };

    const first = await confirmCollection(input);
    // A double-tap, or a retry after a dropped response on tent wifi.
    const second = await confirmCollection(input);

    expect(second.collectionId).toBe(first.collectionId);
    expect(second.alreadyExisted).toBe(true);
    expect(await db.checkoutTransaction.count({ where: { personId: person["05"]! } })).toBe(1);
  });
});

describe("the cancellation matrix", () => {
  it("AWAITING_HANDOVER · releases the stock AND the box", async () => {
    const before = await getPersonDesk(sid("02"));
    // 02 has a costume, not a box, so add a box collection to cancel.
    const p10 = await makePerson("10");
    const boxId = await makeBox("10", eventA, p10, [prop]);

    const desk = await getPersonDesk(sid("10"));
    const target = desk!.due[0]!.boxes[0]!;
    const availableBefore = target.lines[0]!.available;

    const collectionId = await collect("10", eventA);
    expect((await getPersonDesk(sid("10")))?.due).toHaveLength(0);

    await cancelCollection(collectionId, "changed their mind");

    const after = await getPersonDesk(sid("10"));
    // The box is collectable again: nothing ever left the shelf.
    expect(after?.due[0]?.boxes.map((b) => b.boxId)).toEqual([boxId]);
    // Stock came back with it.
    expect(after?.due[0]?.boxes[0]?.lines[0]?.available).toBe(availableBefore);
    // And they are not left owing something they never received.
    expect(after?.held).toHaveLength(0);
    expect(before).toBeTruthy();
  });

  it("AWAITING_HANDOVER · a cancelled box can then actually be collected again", async () => {
    const desk = await getPersonDesk(sid("10"));
    const target = desk!.due[0]!.boxes[0]!;

    const again = await confirmCollection({
      requestId: randomUUID(),
      personId: person["10"]!,
      eventId: eventA,
      boxIds: [target.boxId],
      lines: target.lines.map((l) => ({
        itemId: l.itemId,
        qty: l.plannedQty,
        boxId: target.boxId,
        expectedReturnDate: "2026-09-02",
      })),
    });

    const row = await db.box.findUniqueOrThrow({
      where: { id: target.boxId },
      select: { collectedAt: true, collectedTxId: true },
    });
    expect(row.collectedAt).not.toBeNull();
    expect(row.collectedTxId).toBe(again.collectionId);
  });

  it("COMPLETED · refuses, and the box stays collected", async () => {
    const open = await getOpenCollectionFor(person["10"]!);
    await completeCollection(open!.collectionId);

    await expect(cancelCollection(open!.collectionId, "too late")).rejects.toThrow(
      /already completed/i,
    );

    const boxes = await db.box.count({
      where: { collectedTxId: open!.collectionId, collectedAt: { not: null } },
    });
    expect(boxes).toBe(1);
  });

  it("COMPLETED · cannot be completed twice", async () => {
    const done = await db.checkoutTransaction.findFirstOrThrow({
      where: { personId: person["10"]!, status: "COMPLETED" },
      select: { id: true },
    });
    await expect(completeCollection(done.id)).rejects.toThrow(/already completed/i);
  });

  it("a cancel frees only what THAT collection claimed", async () => {
    // Two people, two boxes, both collected. Cancelling one must not free the
    // other — scoping by person or by item would.
    const pA = await makePerson("11");
    const pB = await makePerson("12");
    await makeBox("11", eventA, pA, [prop]);
    await makeBox("12", eventA, pB, [prop]);

    const idA = await collect("11", eventA);
    await collect("12", eventA);

    await cancelCollection(idA, "only this one");

    expect((await getPersonDesk(sid("11")))?.due).toHaveLength(1);
    expect((await getPersonDesk(sid("12")))?.due).toHaveLength(0);
  });
});

describe("two desks settling the same collection", () => {
  /**
   * The end-of-day check had this hole and it double-counted units into a
   * negative pending balance. The same shape of code guards every other
   * transition, so each one gets the same race run at it.
   */
  it("concurrent cancels cannot both land", async () => {
    const p = await makePerson("20");
    await makeBox("20", eventA, p, [prop]);
    const collectionId = await collect("20", eventA);

    const results = await Promise.allSettled([
      cancelCollection(collectionId, "one"),
      cancelCollection(collectionId, "two"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);

    // Released exactly once, not twice.
    expect(
      await db.box.count({ where: { collectedTxId: collectionId } }),
    ).toBe(0);
    expect((await getPersonDesk(sid("20")))?.due).toHaveLength(1);
  });

  it("a complete racing a cancel cannot both land", async () => {
    const p = await makePerson("21");
    await makeBox("21", eventA, p, [prop]);
    const collectionId = await collect("21", eventA);

    const results = await Promise.allSettled([
      completeCollection(collectionId),
      cancelCollection(collectionId, "raced"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);

    const row = await db.checkoutTransaction.findUniqueOrThrow({
      where: { id: collectionId },
      select: { status: true },
    });
    expect(["COMPLETED", "CANCELLED"]).toContain(row.status);
  });
});

describe("an abandoned collection is findable", () => {
  it("the next lookup offers it rather than leaving the box stranded", async () => {
    const p13 = await makePerson("13");
    await makeBox("13", eventA, p13, [prop]);
    const collectionId = await collect("13", eventA);

    const open = await getOpenCollectionFor(p13);
    expect(open?.collectionId).toBe(collectionId);
    expect(open?.status).toBe("AWAITING_HANDOVER");
    // With enough on it to decide whether to carry on or put it back.
    expect(open?.groups.length).toBeGreaterThan(0);
    expect(open?.totalUnits).toBeGreaterThan(0);
  });

  it("and there is none once it is settled", async () => {
    const open = await getOpenCollectionFor(person["13"]!);
    await completeCollection(open!.collectionId);
    expect(await getOpenCollectionFor(person["13"]!)).toBeNull();
  });
});

describe("the fetch list", () => {
  it("groups a box into one stop, not one stop per prop", async () => {
    const p14 = await makePerson("14");
    await makeBox("14", eventA, p14, [prop, prop2]);
    const collectionId = await collect("14", eventA);

    const list = await getFetchList(collectionId);
    expect(list?.groups).toHaveLength(1);
    expect(list?.groups[0]?.boxId).not.toBeNull();
    expect(list?.groups[0]?.lines).toHaveLength(2);
    expect(list?.totalUnits).toBe(2);
  });

  it("keeps costumes out of the box group, with their bags", async () => {
    const collectionId = await collect("02", eventA);
    const list = await getFetchList(collectionId);

    const loose = list!.groups.find((g) => g.boxId === null);
    expect(loose).toBeDefined();
    expect(loose!.lines.every((l) => l.boxes.length === 0)).toBe(true);
  });
});
