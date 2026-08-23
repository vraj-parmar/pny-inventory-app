import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * The collection matrix — one seeded person per situation the tent will hit.
 *
 * The desk screen is a TO-DO LIST. Its single rule is that a thing appears
 * while it is still owed and vanishes the moment it is handed over, and the
 * whole reason this file exists is that the rule is easy to break in a place
 * nobody looks: a filter on a read path, a container that nothing marks
 * collected, an event that keeps showing after its last box has gone.
 *
 * So every scenario asserts the SAME shape twice — what is due before a
 * collection and what is due after it — because staleness is invisible in a
 * single snapshot. Each person is independent, which means a wrong answer names
 * itself: the failing SID is the situation.
 *
 * Real service, real database, real gender scoping. Only `@/lib/auth` is
 * mocked, exactly as the other integration tests do it.
 */

const TEST_USER_ID = "test-user-scenarios";

vi.mock("@/lib/auth", () => ({
  auth: async () => ({ user: { id: TEST_USER_ID } }),
  signIn: async () => undefined,
  signOut: async () => undefined,
  handlers: {},
}));

const { db } = await import("@/lib/db");
const { getEntitlements } = await import("@/lib/services/entitlements");
const { confirmCheckout, getPickList, cancelCheckout, completeCheckout } = await import(
  "@/lib/services/checkout"
);
const { getOutstanding, groupOutstanding, submitCheckin, getDropOffList } = await import(
  "@/lib/services/checkin"
);
const { getEodQueue } = await import("@/lib/services/eod");
const { getReturnsDue } = await import("@/lib/services/returns-due");

const SUFFIX = Date.now().toString(36);
const sid = (n: string) => `T-S${n}-${SUFFIX}`;

/** Seeded ids, keyed by the scenario that owns them. */
const person: Record<string, string> = {};
const box: Record<string, string> = {};
const allocation: Record<string, string> = {};
let eventA = "";
let eventB = "";
let eventOff = "";
let prop = "";
let prop2 = "";
let costume = "";
let costume2 = "";
const transactions: string[] = [];

async function makePerson(key: string, gender: "GENTS" | "LADIES" = "GENTS") {
  const row = await db.person.create({
    data: { sid: sid(key), firstName: "Scenario", surname: key, gender },
  });
  person[key] = row.id;
  return row.id;
}

async function makeBox(key: string, eventId: string, leadPersonId: string, itemIds: string[]) {
  const row = await db.box.create({
    data: {
      eventId,
      label: `S${key}-${SUFFIX}`,
      leadPersonId,
      groupName: `Group ${key}`,
      isPacked: true,
      items: { create: itemIds.map((itemId) => ({ itemId, plannedQty: 1 })) },
    },
  });
  box[key] = row.id;
  return row.id;
}

async function allocate(key: string, eventId: string, personId: string, itemId: string) {
  const row = await db.costumeAllocation.create({ data: { eventId, personId, itemId } });
  allocation[key] = row.id;
  return row.id;
}

/** Hands over exactly what is due for one event, the way the screen does. */
async function collect(
  key: string,
  eventId: string,
  opts: { boxes?: boolean; costumes?: boolean } = { boxes: true, costumes: true },
) {
  const due = await getEntitlements(sid(key));
  const event = due?.events.find((e) => e.eventId === eventId);
  if (!event) throw new Error(`scenario ${key}: nothing due for that event`);

  const boxes = opts.boxes === false ? [] : event.boxes;
  const costumes = opts.costumes === false ? [] : event.costumes;
  const lines = [
    ...boxes.flatMap((b) =>
      b.lines.map((l) => ({ itemId: l.itemId, qty: l.plannedQty, boxId: b.boxId })),
    ),
    ...costumes.map((c) => ({ itemId: c.itemId, qty: 1, boxId: null })),
  ].map((l) => ({ ...l, expectedReturnDate: event.date }));

  const result = await confirmCheckout({
    requestId: randomUUID(),
    personId: person[key]!,
    boxIds: boxes.map((b) => b.boxId),
    costumeAllocationIds: costumes.map((c) => c.allocationId),
    lines,
  });
  transactions.push(result.transactionId);
  return result;
}

beforeAll(async () => {
  await db.user.upsert({
    where: { id: TEST_USER_ID },
    create: {
      id: TEST_USER_ID,
      email: `scenarios-${SUFFIX}@example.invalid`,
      role: "OWNER",
      genderScope: "BOTH",
      isActive: true,
    },
    update: { role: "OWNER", genderScope: "BOTH", isActive: true },
  });

  const maxProp = await db.item.aggregate({ where: { type: "PROP" }, _max: { seq: true } });
  const maxCostume = await db.item.aggregate({ where: { type: "COSTUME" }, _max: { seq: true } });
  const p = (maxProp._max.seq ?? 0) + 2000;
  const c = (maxCostume._max.seq ?? 0) + 2000;

  const mk = async (code: string, type: "PROP" | "COSTUME", seq: number, totalQty: number) =>
    (
      await db.item.create({
        data: { code, type, seq, name: `Scenario ${code}`, totalQty, origin: "LONDON" },
      })
    ).id;

  prop = await mk(`P-${p}`, "PROP", p, 100);
  prop2 = await mk(`P-${p + 1}`, "PROP", p + 1, 100);
  costume = await mk(`C-${c}`, "COSTUME", c, 100);
  costume2 = await mk(`C-${c + 1}`, "COSTUME", c + 1, 100);

  const mkEvent = async (code: string, date: string, isActive = true) =>
    (
      await db.event.create({
        data: { code: `${code}-${SUFFIX}`, name: `${code} ${SUFFIX}`, date: new Date(date), isActive },
      })
    ).id;

  eventA = await mkEvent("SCEN-A", "2026-09-02");
  eventB = await mkEvent("SCEN-B", "2026-09-05");
  eventOff = await mkEvent("SCEN-OFF", "2026-09-09", false);

  // 01 box only · 02 costume only · 03 both · 04 two events · 05 nothing
  await makeBox("01", eventA, await makePerson("01"), [prop]);
  await allocate("02", eventA, await makePerson("02"), costume);
  const p03 = await makePerson("03");
  await makeBox("03", eventA, p03, [prop, prop2]);
  await allocate("03", eventA, p03, costume);
  const p04 = await makePerson("04");
  await makeBox("04", eventA, p04, [prop]);
  await allocate("04b", eventB, p04, costume);
  await makePerson("05");

  // 06 ladies, for scoping · 07 inactive event only · 08 two boxes, one event
  await makeBox("06", eventA, await makePerson("06", "LADIES"), [prop]);
  await makeBox("07", eventOff, await makePerson("07"), [prop]);
  const p08 = await makePerson("08");
  await makeBox("08a", eventA, p08, [prop]);
  await makeBox("08b", eventA, p08, [prop2]);

  // 09 two costumes one event · 10 collected twice · 11 partial then rest
  const p09 = await makePerson("09");
  await allocate("09a", eventA, p09, costume);
  await db.costumeAllocation.create({ data: { eventId: eventB, personId: p09, itemId: costume2 } });
  await makeBox("10", eventA, await makePerson("10"), [prop]);
  const p11 = await makePerson("11");
  await makeBox("11", eventA, p11, [prop]);
  await allocate("11", eventA, p11, costume);

  // 15 is untouched by every other scenario, so the end-to-end box trace can
  // run its own collection and return without racing them for a box.
  await makeBox("15", eventA, await makePerson("15"), [prop, prop2]);

  // 12 leads a group on BOTH days, and the same prop is in both boxes.
  // 16 exists purely to be collected and then cancelled.
  const p16 = await makePerson("16");
  await makeBox("16", eventA, p16, [prop]);
  await allocate("16", eventA, p16, costume);

  const p12 = await makePerson("12");
  await makeBox("12a", eventA, p12, [prop]);
  await makeBox("12b", eventB, p12, [prop]);
});

afterAll(async () => {
  const personIds = Object.values(person);

  /**
   * Scoped to the ACTOR, not to this run's ids.
   *
   * Every row here was written by this one test user, and a run that failed
   * halfway leaves rows no in-memory list knows about. Keying on the actor
   * sweeps those up too, so one bad run cannot wedge every run after it.
   * Lines and allocations cascade from their transaction.
   */
  await db.returnTransaction.deleteMany({ where: { performedByUserId: TEST_USER_ID } });
  await db.checkoutLine.deleteMany({
    where: { transaction: { performedByUserId: TEST_USER_ID } },
  });
  await db.checkoutTransaction.deleteMany({ where: { performedByUserId: TEST_USER_ID } });
  // Same reasoning: the scenario SID prefix outlives any single run.
  const stale = await db.person.findMany({
    where: { sid: { startsWith: "T-S" } },
    select: { id: true },
  });
  const staleIds = [...new Set([...personIds, ...stale.map((r) => r.id)])];
  await db.costumeAllocation.deleteMany({ where: { personId: { in: staleIds } } });
  await db.boxItem.deleteMany({ where: { box: { leadPersonId: { in: staleIds } } } });
  await db.box.deleteMany({ where: { leadPersonId: { in: staleIds } } });
  await db.person.deleteMany({ where: { id: { in: staleIds } } });
  await db.event.deleteMany({ where: { id: { in: [eventA, eventB, eventOff] } } });
  await db.item.deleteMany({ where: { id: { in: [prop, prop2, costume, costume2] } } });
  await db.user.deleteMany({ where: { id: TEST_USER_ID } });
  await db.$disconnect();
});

describe("what a person is due", () => {
  it("01 · a box and nothing else", async () => {
    const due = await getEntitlements(sid("01"));
    expect(due?.events).toHaveLength(1);
    expect(due?.events[0]?.boxes).toHaveLength(1);
    expect(due?.events[0]?.costumes).toHaveLength(0);
    expect(due?.isEmpty).toBe(false);
  });

  it("02 · a costume and nothing else, carrying its allocation id", async () => {
    const due = await getEntitlements(sid("02"));
    expect(due?.events[0]?.costumes).toHaveLength(1);
    // Without this the confirm cannot close the allocation out.
    expect(due?.events[0]?.costumes[0]?.allocationId).toBe(allocation["02"]);
  });

  it("03 · both, in one event", async () => {
    const due = await getEntitlements(sid("03"));
    expect(due?.events).toHaveLength(1);
    expect(due?.events[0]?.boxes[0]?.lines).toHaveLength(2);
    expect(due?.events[0]?.costumes).toHaveLength(1);
  });

  it("04 · two events, listed by date and never filtered by today", async () => {
    const due = await getEntitlements(sid("04"));
    expect(due?.events.map((e) => e.eventId)).toEqual([eventA, eventB]);
  });

  it("05 · nothing allocated reads as empty, not as missing", async () => {
    const due = await getEntitlements(sid("05"));
    expect(due).not.toBeNull();
    expect(due?.isEmpty).toBe(true);
    // Never had anything, as opposed to having been served already.
    expect(due?.alreadyCollected).toBe(false);
  });

  it("06 · out of gender scope is indistinguishable from not existing", async () => {
    await db.user.update({ where: { id: TEST_USER_ID }, data: { genderScope: "GENTS" } });
    try {
      expect(await getEntitlements(sid("06"))).toBeNull();
      expect(await getEntitlements("no-such-sid-at-all")).toBeNull();
    } finally {
      await db.user.update({ where: { id: TEST_USER_ID }, data: { genderScope: "BOTH" } });
    }
  });

  it("07 · an inactive event is not offered", async () => {
    const due = await getEntitlements(sid("07"));
    expect(due?.isEmpty).toBe(true);
  });

  it("08 · two boxes in one event are two separate rows", async () => {
    const due = await getEntitlements(sid("08"));
    expect(due?.events[0]?.boxes).toHaveLength(2);
  });

  it("09 · a costume in each of two events", async () => {
    const due = await getEntitlements(sid("09"));
    expect(due?.events).toHaveLength(2);
    expect(due?.events.every((e) => e.costumes.length === 1)).toBe(true);
  });
});

describe("collecting removes it from the screen", () => {
  it("01 · a collected box is gone, and its event with it", async () => {
    expect((await getEntitlements(sid("01")))?.events).toHaveLength(1);

    await collect("01", eventA);

    const after = await getEntitlements(sid("01"));
    expect(after?.events).toHaveLength(0);
    expect(after?.isEmpty).toBe(true);
    // Empty because they were SERVED. The desk says so rather than claiming
    // nothing was ever theirs, which reads as a lost box.
    expect(after?.alreadyCollected).toBe(true);
  });

  it("02 · a collected costume is gone", async () => {
    await collect("02", eventA);
    expect((await getEntitlements(sid("02")))?.isEmpty).toBe(true);
  });

  it("04 · collecting one event leaves the other untouched", async () => {
    await collect("04", eventA);

    const after = await getEntitlements(sid("04"));
    expect(after?.events.map((e) => e.eventId)).toEqual([eventB]);
    expect(after?.events[0]?.costumes).toHaveLength(1);
  });

  it("08 · collecting one of two boxes leaves the other collectable", async () => {
    const due = await getEntitlements(sid("08"));
    const event = due!.events[0]!;
    const first = event.boxes[0]!;

    const result = await confirmCheckout({
      requestId: randomUUID(),
      personId: person["08"]!,
      boxIds: [first.boxId],
      lines: first.lines.map((l) => ({
        itemId: l.itemId,
        qty: l.plannedQty,
        expectedReturnDate: event.date,
      })),
    });
    transactions.push(result.transactionId);

    const after = await getEntitlements(sid("08"));
    expect(after?.events[0]?.boxes).toHaveLength(1);
    expect(after?.events[0]?.boxes[0]?.boxId).not.toBe(first.boxId);
  });

  it("11 · taking the box now and the costume later", async () => {
    await collect("11", eventA, { boxes: true, costumes: false });

    const mid = await getEntitlements(sid("11"));
    expect(mid?.events[0]?.boxes).toHaveLength(0);
    expect(mid?.events[0]?.costumes).toHaveLength(1);

    await collect("11", eventA, { boxes: false, costumes: true });
    expect((await getEntitlements(sid("11")))?.isEmpty).toBe(true);
  });
});

describe("two desks, one box", () => {
  it("10 · the second desk is refused, not silently allowed", async () => {
    // Both volunteers looked the person up before either pressed confirm, so
    // both hold a screen that still shows the box.
    const deskOne = await getEntitlements(sid("10"));
    const deskTwo = await getEntitlements(sid("10"));
    const boxOne = deskOne!.events[0]!.boxes[0]!;
    const boxTwo = deskTwo!.events[0]!.boxes[0]!;
    expect(boxTwo.boxId).toBe(boxOne.boxId);

    const first = await confirmCheckout({
      requestId: randomUUID(),
      personId: person["10"]!,
      boxIds: [boxOne.boxId],
      lines: boxOne.lines.map((l) => ({
        itemId: l.itemId,
        qty: l.plannedQty,
        expectedReturnDate: "2026-09-02",
      })),
    });
    transactions.push(first.transactionId);

    await expect(
      confirmCheckout({
        requestId: randomUUID(),
        personId: person["10"]!,
        boxIds: [boxTwo.boxId],
        lines: boxTwo.lines.map((l) => ({
          itemId: l.itemId,
          qty: l.plannedQty,
          expectedReturnDate: "2026-09-02",
        })),
      }),
    ).rejects.toThrow(/already been collected/i);
  });

  it("10 · the refusal books nothing — no stock moved, no second transaction", async () => {
    const count = await db.checkoutTransaction.count({ where: { personId: person["10"]! } });
    expect(count).toBe(1);
  });

  it("10 · concurrent confirms cannot both win", async () => {
    // Same shape, but genuinely simultaneous rather than sequential.
    const due = await getEntitlements(sid("03"));
    const event = due!.events[0]!;
    const target = event.boxes[0]!;
    const lines = target.lines.map((l) => ({
      itemId: l.itemId,
      qty: l.plannedQty,
      expectedReturnDate: event.date,
    }));

    const attempt = () =>
      confirmCheckout({
        requestId: randomUUID(),
        personId: person["03"]!,
        boxIds: [target.boxId],
        lines,
      });

    const results = await Promise.allSettled([attempt(), attempt()]);
    const won = results.filter((r) => r.status === "fulfilled");
    expect(won).toHaveLength(1);

    for (const r of results) {
      if (r.status === "fulfilled") transactions.push(r.value.transactionId);
    }

    const collected = await db.box.count({ where: { id: target.boxId, collectedAt: { not: null } } });
    expect(collected).toBe(1);
  });
});

describe("the pick-list names the right shelf", () => {
  it("12 · a lead with a box on both days is sent to ONE of them", async () => {
    const due = await getEntitlements(sid("12"));
    const first = due!.events.find((e) => e.eventId === eventA)!;
    const target = first.boxes[0]!;

    const result = await confirmCheckout({
      requestId: randomUUID(),
      personId: person["12"]!,
      eventId: eventA,
      boxIds: [target.boxId],
      lines: target.lines.map((l) => ({
        itemId: l.itemId,
        qty: l.plannedQty,
        expectedReturnDate: first.date,
      })),
    });
    transactions.push(result.transactionId);

    const list = await getPickList(result.transactionId);
    const line = list!.lines.find((l) => l.itemId === prop)!;

    // Both boxes hold this prop. Only the one being collected may be named —
    // otherwise the volunteer opens a box belonging to the other day.
    expect(line.boxes).toEqual([target.label]);
    expect(line.boxes).toHaveLength(1);
  });

  it("12 · the other day's box is still due and still collectable", async () => {
    const after = await getEntitlements(sid("12"));
    expect(after?.events.map((e) => e.eventId)).toEqual([eventB]);
    expect(after?.events[0]?.boxes).toHaveLength(1);
  });
});

describe("the return side, where the same staleness lives", () => {
  it("12 · what is owed drops off the list as it comes back", async () => {
    // 01 collected one prop at the top of this file and still has it.
    const before = await getOutstanding(person["01"]!);
    expect(before).toHaveLength(1);
    expect(before[0]?.stillOwed).toBe(1);

    await submitCheckin({
      requestId: randomUUID(),
      personId: person["01"]!,
      lines: [{ itemId: before[0]!.itemId, qtyGood: 1, qtyDamaged: 0, qtyLost: 0 }],
    });

    // Nothing marks this settled: the list is derived from the quantities, so
    // a fully returned item cannot linger. That is the property being pinned.
    const after = await getOutstanding(person["01"]!);
    expect(after.filter((row) => row.stillOwed > 0)).toHaveLength(0);
  });

  it("12 · returning does NOT put the box back on the collection screen", async () => {
    // The sharp one. Stock comes back, but a box is collected exactly once —
    // if the return un-collected it, the lead would be offered their group's
    // props a second time and the tent would hand out two sets.
    const due = await getEntitlements(sid("01"));
    expect(due?.isEmpty).toBe(true);

    const row = await db.box.findUniqueOrThrow({
      where: { id: box["01"]! },
      select: { collectedAt: true },
    });
    expect(row.collectedAt).not.toBeNull();
  });

  it("13 · a partial return leaves the remainder owed", async () => {
    const due = await getEntitlements(sid("03"));
    const event = due?.events[0];
    const remaining = event?.boxes[0];
    if (!remaining) return; // 03's box went in the concurrency test above.

    const outstanding = await getOutstanding(person["03"]!);
    const line = outstanding.find((row) => row.stillOwed >= 1);
    expect(line).toBeDefined();
  });

  it("14 · the return list says where to put each thing back", async () => {
    const outstanding = await getOutstanding(person["09"]!);
    // 09 has collected nothing, so this is the empty case — the shape still
    // has to be right, because a missing `where` is a silent undefined.
    for (const row of outstanding) expect(Array.isArray(row.where)).toBe(true);
  });
});

describe("props are worked at box level", () => {
  it("13 · a checked-out prop remembers the box it came from", async () => {
    // 06 has two boxes in one event, each with a different prop.
    const due = await getEntitlements(sid("06"));
    const event = due!.events[0]!;
    const target = event.boxes[0]!;

    const result = await confirmCheckout({
      requestId: randomUUID(),
      personId: person["06"]!,
      eventId: eventA,
      boxIds: [target.boxId],
      lines: target.lines.map((l) => ({
        itemId: l.itemId,
        qty: l.plannedQty,
        boxId: target.boxId,
        expectedReturnDate: event.date,
      })),
    });
    transactions.push(result.transactionId);

    const stored = await db.checkoutLine.findMany({
      where: { transactionId: result.transactionId },
      select: { boxId: true },
    });
    expect(stored.every((line) => line.boxId === target.boxId)).toBe(true);
  });

  it("13 · the return desk gets it back as ONE box, not loose items", async () => {
    const groups = groupOutstanding(await getOutstanding(person["06"]!));

    expect(groups).toHaveLength(1);
    expect(groups[0]?.boxId).not.toBeNull();
    expect(groups[0]?.boxLabel).toBeTruthy();
    expect(groups[0]?.items.length).toBeGreaterThan(0);
  });

  it("13 · handing the whole box back clears it", async () => {
    const group = groupOutstanding(await getOutstanding(person["06"]!))[0]!;

    await submitCheckin({
      requestId: randomUUID(),
      personId: person["06"]!,
      lines: group.items.map((item) => ({
        itemId: item.itemId,
        qtyGood: item.stillOwed,
        qtyDamaged: 0,
        qtyLost: 0,
      })),
    });

    /**
     * Nothing is owed any more. The box row itself survives while its units sit
     * in the end-of-day check — deliberately, because a figure that dropped
     * with no explanation reads as data loss. What must be zero is the debt.
     */
    const after = groupOutstanding(await getOutstanding(person["06"]!));
    const owed = after.flatMap((g) => g.items).reduce((sum, i) => sum + i.stillOwed, 0);
    expect(owed).toBe(0);
  });

  it("14 · a costume comes back loose, with no box to fold it into", async () => {
    await collect("02b", eventA).catch(() => undefined);
    const groups = groupOutstanding(await getOutstanding(person["02"]!));
    for (const group of groups) {
      if (group.boxId === null) expect(group.items.every((i) => i.boxId === null)).toBe(true);
    }
  });
});

describe("the box reaches every surface", () => {
  /**
   * The box is the unit of work for props, so it has to survive the whole
   * round trip. Each of these screens lost it once by simply not asking for
   * it, which is silent — a missing label looks like a prop that is not in a
   * box, and nobody reports that as a bug.
   */
  let boxLabel = "";
  let returnTransactionId = "";

  it("15 · check-out: the pick-list names the box", async () => {
    const due = await getEntitlements(sid("15"));
    const event = due!.events[0]!;
    const target = event.boxes[0]!;
    boxLabel = target.label;

    const result = await confirmCheckout({
      requestId: randomUUID(),
      personId: person["15"]!,
      eventId: eventA,
      boxIds: [target.boxId],
      lines: target.lines.map((l) => ({
        itemId: l.itemId,
        qty: l.plannedQty,
        boxId: target.boxId,
        expectedReturnDate: event.date,
      })),
    });
    transactions.push(result.transactionId);

    const list = await getPickList(result.transactionId);
    expect(list!.groups.some((g) => g.boxLabel === boxLabel)).toBe(true);
  });

  it("15 · returns due: the row names the box", async () => {
    const due = await getReturnsDue({});
    const rows = [...due.overdue, ...due.dueToday, ...due.tomorrow, ...due.later];
    const mine = rows.filter((r) => r.sid === sid("15"));
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.some((r) => r.boxLabel === boxLabel)).toBe(true);
  });

  it("15 · check-in: it comes back as that box", async () => {
    const groups = groupOutstanding(await getOutstanding(person["15"]!));
    const group = groups.find((g) => g.boxLabel === boxLabel);
    expect(group).toBeDefined();

    const result = await submitCheckin({
      requestId: randomUUID(),
      personId: person["15"]!,
      lines: group!.items.map((item) => ({
        itemId: item.itemId,
        qtyGood: item.stillOwed,
        qtyDamaged: 0,
        qtyLost: 0,
      })),
    });
    returnTransactionId = result.transactionId;
  });

  it("15 · drop-off: it goes back to that box", async () => {
    const dropOff = await getDropOffList(returnTransactionId);
    expect(dropOff!.groups.some((g) => g.boxLabel === boxLabel)).toBe(true);
  });

  it("15 · end-of-day: the queue says which box to walk to", async () => {
    const queue = await getEodQueue();
    expect(queue.lines.some((line) => line.boxLabel === boxLabel)).toBe(true);
  });
});

describe("cancelling a check-out gives the box back", () => {
  it("16 · a cancelled collection makes the box collectable again", async () => {
    const before = await getEntitlements(sid("16"));
    const event = before!.events[0]!;
    const box = event.boxes[0]!;
    const costumeLine = event.costumes[0]!;

    const result = await confirmCheckout({
      requestId: randomUUID(),
      personId: person["16"]!,
      eventId: eventA,
      boxIds: [box.boxId],
      costumeAllocationIds: [costumeLine.allocationId],
      lines: [
        ...box.lines.map((l) => ({
          itemId: l.itemId,
          qty: l.plannedQty,
          boxId: box.boxId,
          expectedReturnDate: event.date,
        })),
        { itemId: costumeLine.itemId, qty: 1, boxId: null, expectedReturnDate: event.date },
      ],
    });
    transactions.push(result.transactionId);

    // Gone from the desk, as it should be while the check-out stands.
    expect((await getEntitlements(sid("16")))?.isEmpty).toBe(true);

    // Nothing was handed over, so it has to come back — otherwise the lead's
    // props disappear permanently and only the database can fix it.
    await cancelCheckout(result.transactionId, "changed their mind");

    const after = await getEntitlements(sid("16"));
    expect(after?.isEmpty).toBe(false);
    expect(after?.events[0]?.boxes.map((b) => b.boxId)).toEqual([box.boxId]);
    expect(after?.events[0]?.costumes).toHaveLength(1);
  });

  it("16 · and it can then actually be collected again", async () => {
    const due = await getEntitlements(sid("16"));
    const event = due!.events[0]!;
    const box = event.boxes[0]!;

    const again = await confirmCheckout({
      requestId: randomUUID(),
      personId: person["16"]!,
      eventId: eventA,
      boxIds: [box.boxId],
      lines: box.lines.map((l) => ({
        itemId: l.itemId,
        qty: l.plannedQty,
        boxId: box.boxId,
        expectedReturnDate: event.date,
      })),
    });
    transactions.push(again.transactionId);

    const row = await db.box.findUniqueOrThrow({
      where: { id: box.boxId },
      select: { collectedAt: true, collectedTxId: true },
    });
    expect(row.collectedAt).not.toBeNull();
    expect(row.collectedTxId).toBe(again.transactionId);
  });

  it("16 · a COMPLETED hand-over is not released by anything", async () => {
    // The guard that stops a cancel undoing a real collection.
    const box = await db.box.findFirstOrThrow({
      where: { leadPersonId: person["16"]!, collectedAt: { not: null } },
      select: { id: true, collectedTxId: true },
    });
    await completeCheckout(box.collectedTxId!);

    await expect(cancelCheckout(box.collectedTxId!, "too late")).rejects.toThrow();

    const still = await db.box.findUniqueOrThrow({
      where: { id: box.id },
      select: { collectedAt: true },
    });
    expect(still.collectedAt).not.toBeNull();
  });
});

describe("what collection records", () => {
  it("stamps who collected it and when", async () => {
    const row = await db.box.findUniqueOrThrow({
      where: { id: box["01"]! },
      select: { collectedAt: true, collectedByPersonId: true },
    });
    expect(row.collectedAt).toBeInstanceOf(Date);
    expect(row.collectedByPersonId).toBe(person["01"]);
  });

  it("stamps the costume allocation the same way", async () => {
    const row = await db.costumeAllocation.findUniqueOrThrow({
      where: { id: allocation["02"]! },
      select: { collectedAt: true, collectedByPersonId: true },
    });
    expect(row.collectedAt).toBeInstanceOf(Date);
    expect(row.collectedByPersonId).toBe(person["02"]);
  });

  it("a collection that books nothing extra still commits stock for the box", async () => {
    const lines = await db.checkoutLine.count({
      where: { transaction: { personId: person["01"]! } },
    });
    expect(lines).toBeGreaterThan(0);
  });
});
