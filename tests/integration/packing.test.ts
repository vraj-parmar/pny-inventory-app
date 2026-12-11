import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Packing, and the rule it exists to establish: THE PACKED COUNT WINS.
 *
 * A box starts as a number somebody typed into a spreadsheet. Packing is the
 * moment a human opens the crate and counts, and from then on the count is what
 * the desk offers, what the person is charged and what they owe back.
 *
 * Getting that backwards is the v1 bug wearing a new costume — telling somebody
 * they still owe two garlands that were never in the box they were handed. So
 * the arithmetic is followed all the way through: plan → pack short → collect →
 * owe. A test that only checks `packedQty` was written proves nothing, because
 * every one of those steps reads the box again.
 *
 * The second half is the guards. Packing must never be able to stall the desk,
 * and must never touch a crate that has already left the building.
 */

const TEST_USER_ID = "test-user-packing";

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
const { getStillOwed } = await import("@/lib/services/owed");
const { confirmCollection, completeCollection, getFetchList } = await import(
  "@/lib/services/collect"
);
const { getPackingQueue, getBoxToPack, setPackedQty, markPacked, unpackBox } = await import(
  "@/lib/services/packing"
);
const { issuableQty, issuableLines, isFullyCounted, shortfall } = await import("@/lib/boxes");

const SUFFIX = Date.now().toString(36);
const sid = (n: string) => `K${n}${SUFFIX}`;

const person: Record<string, string> = {};
const box: Record<string, string> = {};
let eventId = "";
let prop = "";
let prop2 = "";

async function makePerson(key: string) {
  const row = await db.person.create({
    data: { sid: sid(key), firstName: "Pack", surname: key, gender: "GENTS" },
  });
  person[key] = row.id;
  return row.id;
}

/** A box holding `plannedQty` of each prop, unpacked and uncounted. */
async function makeBox(key: string, lines: Array<{ itemId: string; plannedQty: number }>) {
  const row = await db.box.create({
    data: {
      eventId,
      label: `K${key}-${SUFFIX}`,
      leadPersonId: await makePerson(key),
      groupName: `Group ${key}`,
      items: { create: lines },
    },
  });
  box[key] = row.id;
  return row.id;
}

/** Counts every line of a box at the given quantities, then declares it packed. */
async function pack(key: string, counts: Record<string, number>) {
  const open = await getBoxToPack(box[key]!);
  for (const line of open!.lines) {
    await setPackedQty({ boxItemId: line.boxItemId, packedQty: counts[line.itemId] ?? 0 });
  }
  return markPacked(box[key]!);
}

/** Collects everything the desk currently offers, the way the screen does. */
async function collect(key: string) {
  const desk = await getPersonDesk(sid(key));
  const event = desk?.due.find((e) => e.eventId === eventId);
  if (!event) throw new Error(`${key}: nothing due`);

  const result = await confirmCollection({
    requestId: randomUUID(),
    personId: person[key]!,
    eventId,
    boxIds: event.boxes.map((b) => b.boxId),
    costumeAllocationIds: [],
    lines: event.boxes.flatMap((b) =>
      b.lines.map((l) => ({
        itemId: l.itemId,
        qty: l.qty,
        boxId: b.boxId,
        expectedReturnDate: event.date,
      })),
    ),
  });
  await completeCollection(result.collectionId);
  return result.collectionId;
}

beforeAll(async () => {
  await db.user.upsert({
    where: { id: TEST_USER_ID },
    create: {
      id: TEST_USER_ID,
      email: `packing-${SUFFIX}@example.invalid`,
      role: "OWNER",
      genderScope: "BOTH",
      isActive: true,
    },
    update: { role: "OWNER", genderScope: "BOTH", isActive: true },
  });

  const max = await db.item.aggregate({ where: { type: "PROP" }, _max: { seq: true } });
  const seq = (max._max.seq ?? 0) + 9000;
  const mk = async (n: number, totalQty: number) =>
    (
      await db.item.create({
        data: { code: `P-${n}`, type: "PROP", seq: n, name: `Pack probe ${n}`, totalQty },
      })
    ).id;
  prop = await mk(seq, 500);
  prop2 = await mk(seq + 1, 500);

  eventId = (
    await db.event.create({
      data: { code: `PACK-${SUFFIX}`, name: `Pack ${SUFFIX}`, date: new Date("2026-09-02") },
    })
  ).id;
});

afterAll(async () => {
  const boxIds = Object.values(box);
  const personIds = Object.values(person);
  await db.returnTransaction.deleteMany({ where: { performedByUserId: TEST_USER_ID } });
  await db.checkoutLine.deleteMany({
    where: { transaction: { performedByUserId: TEST_USER_ID } },
  });
  await db.checkoutTransaction.deleteMany({ where: { performedByUserId: TEST_USER_ID } });
  await db.boxItem.deleteMany({ where: { boxId: { in: boxIds } } });
  await db.box.deleteMany({ where: { id: { in: boxIds } } });
  await db.person.deleteMany({ where: { id: { in: personIds } } });
  await db.event.deleteMany({ where: { id: eventId } });
  await db.item.deleteMany({ where: { id: { in: [prop, prop2] } } });
  await db.user.deleteMany({ where: { id: TEST_USER_ID } });
  await db.$disconnect();
});

describe("the arithmetic, in isolation", () => {
  it("offers the plan until the box is packed", () => {
    expect(issuableQty({ plannedQty: 8, packedQty: null }, false)).toBe(8);
    // A count taken and then the box re-opened: still the plan, because
    // un-packing hands the decision back to the sheet.
    expect(issuableQty({ plannedQty: 8, packedQty: 6 }, false)).toBe(8);
  });

  it("offers the count once it is packed", () => {
    expect(issuableQty({ plannedQty: 8, packedQty: 6 }, true)).toBe(6);
    // MORE than planned is a real answer too — somebody found extras.
    expect(issuableQty({ plannedQty: 8, packedQty: 11 }, true)).toBe(11);
  });

  it("treats an UNCOUNTED line as the plan, never as zero", () => {
    /**
     * The distinction this whole module turns on. `0` is "I looked, there are
     * none". `null` is "nobody counted this", which is not the same claim and
     * must never remove a crate from the desk on the morning a group arrives
     * for it.
     */
    expect(issuableQty({ plannedQty: 8, packedQty: null }, true)).toBe(8);
    expect(issuableQty({ plannedQty: 8, packedQty: 0 }, true)).toBe(0);
  });

  it("only calls a line short when somebody has actually counted it", () => {
    expect(shortfall({ plannedQty: 8, packedQty: 6 }, true)).toBe(2);
    expect(shortfall({ plannedQty: 8, packedQty: null }, true)).toBe(0);
    // An unopened crate is unknown, not short. Saying "2 short" about it would
    // be inventing a fact.
    expect(shortfall({ plannedQty: 8, packedQty: 6 }, false)).toBe(0);
    // Found extras is not a negative shortfall.
    expect(shortfall({ plannedQty: 8, packedQty: 11 }, true)).toBe(0);
  });

  it("drops lines counted at zero, and keeps uncounted ones", () => {
    const lines = [
      { plannedQty: 4, packedQty: 0 },
      { plannedQty: 4, packedQty: null },
      { plannedQty: 4, packedQty: 2 },
    ];
    expect(issuableLines(lines, true)).toHaveLength(2);
    expect(issuableLines(lines, false)).toHaveLength(3);
  });

  it("refuses to call an empty box fully counted", () => {
    // Nothing to count is not the same as everything counted. Declaring an
    // empty crate packed would put a box on the desk that hands over nothing.
    expect(isFullyCounted([])).toBe(false);
    expect(isFullyCounted([{ plannedQty: 1, packedQty: 0 }])).toBe(true);
    expect(isFullyCounted([{ plannedQty: 1, packedQty: null }])).toBe(false);
  });
});

describe("a short pack follows through to what is owed", () => {
  it("charges what was counted, not what was planned", async () => {
    await makeBox("SHORT", [
      { itemId: prop, plannedQty: 8 },
      { itemId: prop2, plannedQty: 2 },
    ]);

    // Before packing, the desk offers the plan.
    const before = await getPersonDesk(sid("SHORT"));
    const beforeBox = before!.due.find((e) => e.eventId === eventId)!.boxes[0]!;
    expect(beforeBox.lines.find((l) => l.itemId === prop)!.qty).toBe(8);
    expect(beforeBox.isPacked).toBe(false);

    // Only six garlands are in the crate.
    const packed = await pack("SHORT", { [prop]: 6, [prop2]: 2 });
    expect(packed.units).toBe(8);
    expect(packed.shortLines).toBe(1);

    // The desk now offers six, and says why it is not eight.
    const after = await getPersonDesk(sid("SHORT"));
    const afterBox = after!.due.find((e) => e.eventId === eventId)!.boxes[0]!;
    const line = afterBox.lines.find((l) => l.itemId === prop)!;
    expect(afterBox.isPacked).toBe(true);
    expect(line.qty).toBe(6);
    expect(line.plannedQty).toBe(8);
    expect(line.shortfall).toBe(2);

    await collect("SHORT");

    /**
     * The whole point. Six went out, so six is owed — not the eight the
     * spreadsheet said, which is the number that would have people chased for
     * garlands that were never in the crate.
     */
    const owed = await getStillOwed({ sid: sid("SHORT") });
    const rows = [...owed.overdue, ...owed.dueToday, ...owed.tomorrow, ...owed.later].filter(
      (r) => r.sid === sid("SHORT"),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.lines.find((l) => l.itemId === prop)!.stillOwed).toBe(6);
    expect(rows[0]!.units).toBe(8);
  });

  it("removes a line counted at zero from the fetch list entirely", async () => {
    await makeBox("ZERO", [
      { itemId: prop, plannedQty: 3 },
      { itemId: prop2, plannedQty: 5 },
    ]);
    await pack("ZERO", { [prop]: 0, [prop2]: 5 });

    const desk = await getPersonDesk(sid("ZERO"));
    const deskBox = desk!.due.find((e) => e.eventId === eventId)!.boxes[0]!;
    // Not shown as "×0" — a row nobody can action is one every volunteer reads,
    // decides about and ignores, on every lookup, with a queue waiting.
    expect(deskBox.lines).toHaveLength(1);
    expect(deskBox.lines[0]!.itemId).toBe(prop2);

    const collectionId = await collect("ZERO");
    const fetch = await getFetchList(collectionId);
    const fetched = fetch!.groups.flatMap((g) => g.lines);
    expect(fetched.some((l) => l.itemId === prop)).toBe(false);
    expect(fetched.find((l) => l.itemId === prop2)!.qty).toBe(5);
  });

  it("makes a box counted entirely empty disappear, like a collected one", async () => {
    await makeBox("EMPTY", [{ itemId: prop, plannedQty: 4 }]);

    const before = await getPersonDesk(sid("EMPTY"));
    expect(before!.due.find((e) => e.eventId === eventId)!.boxes).toHaveLength(1);

    await pack("EMPTY", { [prop]: 0 });

    const after = await getPersonDesk(sid("EMPTY"));
    // The event goes with its last box, so there is nothing left to render.
    expect(after!.due.find((e) => e.eventId === eventId)).toBeUndefined();
  });

  it("hands over extras when more were found than planned", async () => {
    await makeBox("EXTRA", [{ itemId: prop, plannedQty: 2 }]);
    await pack("EXTRA", { [prop]: 5 });

    const desk = await getPersonDesk(sid("EXTRA"));
    const line = desk!.due.find((e) => e.eventId === eventId)!.boxes[0]!.lines[0]!;
    expect(line.qty).toBe(5);
    expect(line.shortfall).toBe(0);
  });
});

describe("packing is not a gate", () => {
  it("lets an unpacked box be collected, still flagged as uncounted", async () => {
    await makeBox("OPEN", [{ itemId: prop, plannedQty: 3 }]);

    const desk = await getPersonDesk(sid("OPEN"));
    const deskBox = desk!.due.find((e) => e.eventId === eventId)!.boxes[0]!;
    expect(deskBox.isPacked).toBe(false);
    expect(deskBox.lines[0]!.qty).toBe(3);

    // A late packing team must never be able to stall the front door.
    await expect(collect("OPEN")).resolves.toBeTruthy();
  });
});

describe("counting a line", () => {
  it("saves on the spot, so a reload in the store room costs nothing", async () => {
    await makeBox("SAVE", [{ itemId: prop, plannedQty: 4 }]);
    const open = await getBoxToPack(box["SAVE"]!);
    const line = open!.lines[0]!;

    expect(line.packedQty).toBeNull();
    await setPackedQty({ boxItemId: line.boxItemId, packedQty: 3 });

    const reread = await getBoxToPack(box["SAVE"]!);
    expect(reread!.lines[0]!.packedQty).toBe(3);
    expect(reread!.fullyCounted).toBe(true);
    // Counting is not packing. The box is still in the queue.
    expect(reread!.isPacked).toBe(false);
  });

  it("keeps zero and null distinguishable, both ways", async () => {
    await makeBox("NULLABLE", [{ itemId: prop, plannedQty: 4 }]);
    const open = await getBoxToPack(box["NULLABLE"]!);
    const boxItemId = open!.lines[0]!.boxItemId;

    await setPackedQty({ boxItemId, packedQty: 0 });
    expect((await getBoxToPack(box["NULLABLE"]!))!.lines[0]!.packedQty).toBe(0);
    expect((await getBoxToPack(box["NULLABLE"]!))!.fullyCounted).toBe(true);

    // Clearing it back to "not looked at" must be possible — a packer who taps
    // the wrong row needs a way out that is not a wrong number.
    await setPackedQty({ boxItemId, packedQty: null });
    expect((await getBoxToPack(box["NULLABLE"]!))!.lines[0]!.packedQty).toBeNull();
    expect((await getBoxToPack(box["NULLABLE"]!))!.fullyCounted).toBe(false);
  });

  it("refuses a negative count", async () => {
    await makeBox("NEG", [{ itemId: prop, plannedQty: 4 }]);
    const open = await getBoxToPack(box["NEG"]!);
    await expect(
      setPackedQty({ boxItemId: open!.lines[0]!.boxItemId, packedQty: -1 }),
    ).rejects.toThrow();
  });
});

describe("marking packed", () => {
  it("refuses until every line has been counted", async () => {
    await makeBox("PARTIAL", [
      { itemId: prop, plannedQty: 2 },
      { itemId: prop2, plannedQty: 2 },
    ]);
    const open = await getBoxToPack(box["PARTIAL"]!);
    await setPackedQty({ boxItemId: open!.lines[0]!.boxItemId, packedQty: 2 });

    await expect(markPacked(box["PARTIAL"]!)).rejects.toThrow(/not been counted/);
    expect((await getBoxToPack(box["PARTIAL"]!))!.isPacked).toBe(false);
  });

  it("refuses an empty box", async () => {
    await makeBox("HOLLOW", []);
    // Nothing to count. Declaring it packed would put a box on the desk that
    // hands over nothing.
    await expect(markPacked(box["HOLLOW"]!)).rejects.toThrow(/nothing in it/);
  });

  it("refuses to pack a box twice", async () => {
    await makeBox("TWICE", [{ itemId: prop, plannedQty: 1 }]);
    await pack("TWICE", { [prop]: 1 });
    await expect(markPacked(box["TWICE"]!)).rejects.toThrow(/already packed/);
  });

  it("writes exactly one audit row, carrying the counts but no rows", async () => {
    await makeBox("AUDIT", [
      { itemId: prop, plannedQty: 5 },
      { itemId: prop2, plannedQty: 5 },
    ]);
    const before = await db.auditLog.count({
      where: { action: "BOX_PACKED", entityId: box["AUDIT"]! },
    });

    await pack("AUDIT", { [prop]: 4, [prop2]: 5 });

    const rows = await db.auditLog.findMany({
      where: { action: "BOX_PACKED", entityId: box["AUDIT"]! },
      select: { summary: true, data: true },
    });
    // One row for the box, not one per tick. A row per tick would bury the
    // entry that matters (invariant 20a).
    expect(rows).toHaveLength(before + 1);
    expect(rows[0]!.summary).toContain("9 of 10");

    const data = rows[0]!.data as Record<string, unknown>;
    expect(data["packedUnits"]).toBe(9);
    expect(data["shortLines"]).toBe(1);
    // A record that something happened never contains the thing itself
    // (invariant 20b) — counts, never the item rows.
    expect(JSON.stringify(data)).not.toContain(prop);
  });
});

describe("un-packing", () => {
  it("returns the box to the queue and hands the desk back to the plan", async () => {
    await makeBox("UNDO", [{ itemId: prop, plannedQty: 8 }]);
    await pack("UNDO", { [prop]: 6 });

    const packed = await getPersonDesk(sid("UNDO"));
    expect(packed!.due.find((e) => e.eventId === eventId)!.boxes[0]!.lines[0]!.qty).toBe(6);

    await unpackBox(box["UNDO"]!);

    const open = await getBoxToPack(box["UNDO"]!);
    expect(open!.isPacked).toBe(false);
    expect(open!.packedAt).toBeNull();
    // The COUNTS SURVIVE. A box marked packed by a mistaken tap should cost one
    // tap to undo, not a re-count of twelve shelves.
    expect(open!.lines[0]!.packedQty).toBe(6);

    const desk = await getPersonDesk(sid("UNDO"));
    expect(desk!.due.find((e) => e.eventId === eventId)!.boxes[0]!.lines[0]!.qty).toBe(8);
  });

  it("refuses a box that is not packed", async () => {
    await makeBox("NOTPACKED", [{ itemId: prop, plannedQty: 1 }]);
    await expect(unpackBox(box["NOTPACKED"]!)).rejects.toThrow(/not packed/);
  });
});

describe("a collected box is out of reach", () => {
  it("refuses packing, un-packing and re-counting once it has been handed over", async () => {
    await makeBox("GONE", [{ itemId: prop, plannedQty: 2 }]);
    const open = await getBoxToPack(box["GONE"]!);
    const boxItemId = open!.lines[0]!.boxItemId;
    await collect("GONE");

    // Rewriting any of this would make the record disagree with what somebody
    // is physically holding.
    await expect(markPacked(box["GONE"]!)).rejects.toThrow(/handed over/);
    await expect(unpackBox(box["GONE"]!)).rejects.toThrow(/handed over/);
    await expect(setPackedQty({ boxItemId, packedQty: 1 })).rejects.toThrow(/handed over/);
  });

  it("keeps it out of the packing queue", async () => {
    const queue = await getPackingQueue({ eventId, state: "all" });
    expect(queue.rows.some((r) => r.boxId === box["GONE"]!)).toBe(false);
  });
});

describe("the queue", () => {
  it("shows what is still to do by default, and hides what is done", async () => {
    await makeBox("QUEUED", [{ itemId: prop, plannedQty: 1 }]);
    await makeBox("DONE", [{ itemId: prop, plannedQty: 1 }]);
    await pack("DONE", { [prop]: 1 });

    const todo = await getPackingQueue({ eventId });
    expect(todo.rows.some((r) => r.boxId === box["QUEUED"]!)).toBe(true);
    expect(todo.rows.some((r) => r.boxId === box["DONE"]!)).toBe(false);

    const done = await getPackingQueue({ eventId, state: "packed" });
    expect(done.rows.some((r) => r.boxId === box["DONE"]!)).toBe(true);

    const all = await getPackingQueue({ eventId, state: "all" });
    expect(all.rows.length).toBeGreaterThan(todo.rows.length);
  });

  it("reports progress per box, so a half-counted crate is visible", async () => {
    await makeBox("HALF", [
      { itemId: prop, plannedQty: 1 },
      { itemId: prop2, plannedQty: 1 },
    ]);
    const open = await getBoxToPack(box["HALF"]!);
    await setPackedQty({ boxItemId: open!.lines[0]!.boxItemId, packedQty: 1 });

    const queue = await getPackingQueue({ eventId });
    const row = queue.rows.find((r) => r.boxId === box["HALF"]!)!;
    expect(row.itemCount).toBe(2);
    expect(row.countedLines).toBe(1);
  });

  it("finds a box by label, group or the lead's name and SID", async () => {
    for (const term of [`KQUEUED-${SUFFIX}`, "Group QUEUED", "Pack", sid("QUEUED")]) {
      const found = await getPackingQueue({ eventId, state: "all", search: term });
      expect(found.rows.length, `searching for "${term}"`).toBeGreaterThan(0);
    }
    const missing = await getPackingQueue({ eventId, state: "all", search: "nothingmatches" });
    expect(missing.rows).toHaveLength(0);
  });
});

describe("a re-paste wins, and says what it cost", () => {
  it("puts a packed box back in the queue and reports it", async () => {
    const { applyBoxAllocations } = await import("@/lib/services/allocations");

    await makeBox("PASTED", [{ itemId: prop, plannedQty: 4 }]);
    await pack("PASTED", { [prop]: 4 });

    const label = `KPASTED-${SUFFIX}`;
    const code = (await db.item.findUniqueOrThrow({
      where: { id: prop },
      select: { code: true },
    })).code;
    const eventName = (await db.event.findUniqueOrThrow({
      where: { id: eventId },
      select: { name: true },
    })).name;

    const result = await applyBoxAllocations(
      `${eventName}\t${label}\t${sid("PASTED")}\tGroup PASTED\t${code}\t9`,
    );

    // The sheet wins — but not quietly.
    expect(result.boxesUpdated).toBe(1);
    expect(result.packingReset).toBe(1);

    const after = await getBoxToPack(box["PASTED"]!);
    expect(after!.isPacked).toBe(false);
    expect(after!.lines[0]!.plannedQty).toBe(9);
    // The contents were replaced wholesale, so the old count went with them.
    expect(after!.lines[0]!.packedQty).toBeNull();
  });
});

describe("access", () => {
  it("is open to a volunteer, because packing happens where volunteers are", async () => {
    await db.user.update({ where: { id: TEST_USER_ID }, data: { role: "VOLUNTEER" } });
    try {
      await makeBox("VOL", [{ itemId: prop, plannedQty: 2 }]);
      await expect(getPackingQueue({ eventId })).resolves.toBeTruthy();
      await expect(pack("VOL", { [prop]: 2 })).resolves.toBeTruthy();
    } finally {
      await db.user.update({ where: { id: TEST_USER_ID }, data: { role: "OWNER" } });
    }
  });

  it("is not scoped by gender, because a crate of props has none", async () => {
    // A gents-scoped packer must still be able to count a ladies group's crate:
    // scoping it would protect nothing (no phone number reaches this screen)
    // and would strand crates in a store room.
    await db.user.update({ where: { id: TEST_USER_ID }, data: { genderScope: "GENTS" } });
    try {
      const ladies = await db.person.create({
        data: { sid: sid("LADY"), firstName: "Pack", surname: "Lady", gender: "LADIES" },
      });
      person["LADY"] = ladies.id;
      const row = await db.box.create({
        data: {
          eventId,
          label: `KL-${SUFFIX}`,
          leadPersonId: ladies.id,
          items: { create: [{ itemId: prop, plannedQty: 1 }] },
        },
      });
      box["LADY"] = row.id;

      const queue = await getPackingQueue({ eventId, state: "all" });
      expect(queue.rows.some((r) => r.boxId === row.id)).toBe(true);
      await expect(getBoxToPack(row.id)).resolves.toBeTruthy();
    } finally {
      await db.user.update({ where: { id: TEST_USER_ID }, data: { genderScope: "BOTH" } });
    }
  });
});
