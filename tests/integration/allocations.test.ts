import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Applying an allocation paste.
 *
 * The planner is tested separately and purely. This is the half that meets the
 * database, where the failures are different in kind: a SID that is not in the
 * directory, an item code that does not exist, an event nobody spelled right.
 *
 * None of those may stop the paste. Somebody mistyping one SID must not prevent
 * the other three hundred loading, and the skipped list with a reason per row
 * is what tells them which one to go and fix.
 */

const TEST_USER_ID = "test-user-allocations";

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
const { applyBoxAllocations, applyCostumeAllocations } = await import(
  "@/lib/services/allocations"
);
const { getPersonDesk } = await import("@/lib/services/desk");
const { confirmCollection } = await import("@/lib/services/collect");

const SUFFIX = Date.now().toString(36);
const sid = (n: string) => `A${n}${SUFFIX}`;
const EVENT = `ALLOC ${SUFFIX}`;

const person: Record<string, string> = {};
let eventId = "";
let propA = "";
let propB = "";
let costume = "";

const tsv = (...rows: string[][]) => rows.map((r) => r.join("\t")).join("\n");

beforeAll(async () => {
  await db.user.upsert({
    where: { id: TEST_USER_ID },
    create: {
      id: TEST_USER_ID,
      email: `alloc-${SUFFIX}@example.invalid`,
      role: "OWNER",
      genderScope: "BOTH",
      isActive: true,
    },
    update: { role: "OWNER", genderScope: "BOTH", isActive: true },
  });

  const maxP = await db.item.aggregate({ where: { type: "PROP" }, _max: { seq: true } });
  const maxC = await db.item.aggregate({ where: { type: "COSTUME" }, _max: { seq: true } });
  const p = (maxP._max.seq ?? 0) + 8000;
  const c = (maxC._max.seq ?? 0) + 8000;

  propA = (
    await db.item.create({
      data: { code: `P-${p}`, type: "PROP", seq: p, name: "Alloc probe A", totalQty: 50 },
    })
  ).id;
  propB = (
    await db.item.create({
      data: { code: `P-${p + 1}`, type: "PROP", seq: p + 1, name: "Alloc probe B", totalQty: 50 },
    })
  ).id;
  costume = (
    await db.item.create({
      data: { code: `C-${c}`, type: "COSTUME", seq: c, name: "Alloc costume", totalQty: 50 },
    })
  ).id;

  eventId = (
    await db.event.create({
      data: { code: `ALLOC-${SUFFIX}`, name: EVENT, date: new Date("2026-09-02") },
    })
  ).id;

  // 04 and 05 exist only for the untouched-guarantee tests, so those cannot
  // give another scenario's person an extra box and break it from a distance.
  for (const key of ["01", "02", "03", "04", "05"]) {
    const row = await db.person.create({
      data: { sid: sid(key), firstName: "Alloc", surname: key, gender: "GENTS" },
    });
    person[key] = row.id;
  }
});

afterAll(async () => {
  const ids = Object.values(person);
  await db.checkoutLine.deleteMany({
    where: { transaction: { performedByUserId: TEST_USER_ID } },
  });
  await db.checkoutTransaction.deleteMany({ where: { performedByUserId: TEST_USER_ID } });
  await db.costumeAllocation.deleteMany({ where: { eventId } });
  await db.boxItem.deleteMany({ where: { box: { eventId } } });
  await db.box.deleteMany({ where: { eventId } });
  await db.person.deleteMany({ where: { id: { in: ids } } });
  await db.event.deleteMany({ where: { id: eventId } });
  await db.item.deleteMany({ where: { id: { in: [propA, propB, costume] } } });
  await db.user.deleteMany({ where: { id: TEST_USER_ID } });
  await db.$disconnect();
});

async function codeOf(id: string) {
  return (await db.item.findUniqueOrThrow({ where: { id }, select: { code: true } })).code;
}

describe("box allocations", () => {
  it("creates a box and fills it, and the desk sees it immediately", async () => {
    const a = await codeOf(propA);
    const b = await codeOf(propB);

    const result = await applyBoxAllocations(
      tsv(
        [EVENT, "500", sid("01"), "Drum Group", a, "4"],
        [EVENT, "500", sid("01"), "Drum Group", b, "2"],
      ),
    );

    expect(result.boxesCreated).toBe(1);
    expect(result.itemsPlaced).toBe(2);
    expect(result.skipped).toHaveLength(0);

    const desk = await getPersonDesk(sid("01"));
    const box = desk!.due[0]!.boxes[0]!;
    expect(box.label).toBe("500");
    expect(box.groupName).toBe("Drum Group");
    expect(box.lines).toHaveLength(2);
  });

  it("re-pasting REPLACES the contents, so a removed item actually goes", async () => {
    const a = await codeOf(propA);

    // The paste is the plan. A box that lost an item has to lose it, or the
    // sheet and the box disagree and the box wins by accident.
    const result = await applyBoxAllocations(tsv([EVENT, "500", sid("01"), "Drum Group", a, "9"]));

    expect(result.boxesUpdated).toBe(1);
    expect(result.boxesCreated).toBe(0);

    const box = (await getPersonDesk(sid("01")))!.due[0]!.boxes[0]!;
    expect(box.lines).toHaveLength(1);
    expect(box.lines[0]?.plannedQty).toBe(9);
  });

  it("a box NOT in the paste is left completely alone", async () => {
    const a = await codeOf(propA);
    const b = await codeOf(propB);

    // Two boxes exist...
    await applyBoxAllocations(
      tsv(
        [EVENT, "510", sid("04"), "Keep me", a, "3"],
        [EVENT, "511", sid("05"), "Touch me", a, "1"],
      ),
    );

    // ...and a later paste mentions only one of them.
    await applyBoxAllocations(tsv([EVENT, "511", sid("05"), "Touched", b, "7"]));

    const kept = await db.box.findFirstOrThrow({
      where: { eventId, label: "510" },
      select: { groupName: true, items: { select: { plannedQty: true } } },
    });
    // Untouched: same group, same contents, same quantity.
    expect(kept.groupName).toBe("Keep me");
    expect(kept.items).toHaveLength(1);
    expect(kept.items[0]?.plannedQty).toBe(3);

    const touched = await db.box.findFirstOrThrow({
      where: { eventId, label: "511" },
      select: { groupName: true, items: { select: { plannedQty: true } } },
    });
    expect(touched.groupName).toBe("Touched");
    expect(touched.items[0]?.plannedQty).toBe(7);
  });

  it("can move a box to a different lead", async () => {
    const a = await codeOf(propA);
    await applyBoxAllocations(tsv([EVENT, "500", sid("02"), "Drum Group", a, "1"]));

    expect((await getPersonDesk(sid("01")))?.due).toHaveLength(0);
    expect((await getPersonDesk(sid("02")))!.due[0]!.boxes[0]!.label).toBe("500");
  });

  it("skips rows nothing matches, and still writes the rest", async () => {
    const a = await codeOf(propA);

    const result = await applyBoxAllocations(
      tsv(
        [EVENT, "501", sid("03"), "Good", a, "1"],
        [EVENT, "502", "no-such-sid", "Bad SID", a, "1"],
        [EVENT, "503", sid("03"), "Bad code", "P-NOPE", "1"],
        ["No Such Event", "504", sid("03"), "Bad event", a, "1"],
      ),
    );

    expect(result.boxesCreated).toBe(1);
    expect(result.skipped).toHaveLength(3);

    const reasons = result.skipped.map((s) => s.reason).join(" | ");
    expect(reasons).toMatch(/not in the directory/);
    expect(reasons).toMatch(/no item with code P-NOPE/);
    expect(reasons).toMatch(/no event called "No Such Event"/);
  });

  it("refuses to rewrite a box that has already been collected", async () => {
    const a = await codeOf(propA);
    const desk = await getPersonDesk(sid("03"));
    const box = desk!.due[0]!.boxes[0]!;

    await confirmCollection({
      requestId: crypto.randomUUID(),
      personId: person["03"]!,
      eventId,
      boxIds: [box.boxId],
      lines: box.lines.map((l) => ({
        itemId: l.itemId,
        qty: l.plannedQty,
        boxId: box.boxId,
        expectedReturnDate: "2026-09-02",
      })),
    });

    // Somebody is physically holding it. Changing what the system thinks was
    // inside makes the return desk argue with the person carrying it.
    const result = await applyBoxAllocations(
      tsv([EVENT, box.label, sid("03"), "Changed my mind", a, "99"]),
    );

    expect(result.boxesUpdated).toBe(0);
    expect(result.skipped.map((s) => s.reason).join(" ")).toMatch(/already been collected/);

    const contents = await db.boxItem.findMany({
      where: { boxId: box.boxId },
      select: { plannedQty: true },
    });
    expect(contents.every((c) => c.plannedQty !== 99)).toBe(true);
  });

  it("refuses the whole paste only when NOTHING resolves", async () => {
    await expect(
      applyBoxAllocations(tsv(["No Such Event", "600", "nobody", "", "P-NOPE", "1"])),
    ).rejects.toThrow(/None of those rows matched/);
  });
});

describe("costume allocations", () => {
  it("allocates one costume per person and the desk sees it", async () => {
    const c = await codeOf(costume);

    const result = await applyCostumeAllocations(
      tsv([EVENT, sid("01"), c], [EVENT, sid("02"), c]),
    );

    expect(result.allocationsCreated).toBe(2);
    expect(result.skipped).toHaveLength(0);

    const desk = await getPersonDesk(sid("01"));
    expect(desk!.due[0]!.costumes[0]?.code).toBe(c);
  });

  it("a person NOT in the paste keeps their costume", async () => {
    const c = await codeOf(costume);
    await applyCostumeAllocations(tsv([EVENT, sid("01"), c]));

    // A paste about somebody else must not disturb them.
    await applyCostumeAllocations(tsv([EVENT, sid("04"), c]));

    expect(
      await db.costumeAllocation.count({ where: { eventId, personId: person["01"]! } }),
    ).toBe(1);
  });

  it("re-pasting the same person UPDATES rather than duplicating", async () => {
    const c = await codeOf(costume);
    const result = await applyCostumeAllocations(tsv([EVENT, sid("01"), c]));

    expect(result.allocationsCreated).toBe(0);
    expect(result.allocationsUpdated).toBe(1);

    expect(
      await db.costumeAllocation.count({ where: { eventId, personId: person["01"]! } }),
    ).toBe(1);
  });

  it("skips a SID nobody has, and still writes the rest", async () => {
    const c = await codeOf(costume);
    const result = await applyCostumeAllocations(
      tsv([EVENT, sid("03"), c], [EVENT, "nope-nope", c]),
    );

    expect(result.allocationsCreated).toBe(1);
    expect(result.skipped.map((s) => s.reason).join(" ")).toMatch(/not in the directory/);
  });

  it("leaves a collected costume alone", async () => {
    const c = await codeOf(costume);
    const desk = await getPersonDesk(sid("02"));
    const allocation = desk!.due[0]!.costumes[0]!;

    await confirmCollection({
      requestId: crypto.randomUUID(),
      personId: person["02"]!,
      eventId,
      costumeAllocationIds: [allocation.allocationId],
      lines: [
        { itemId: allocation.itemId, qty: 1, boxId: null, expectedReturnDate: "2026-09-02" },
      ],
    });

    const result = await applyCostumeAllocations(tsv([EVENT, sid("02"), c]));
    expect(result.allocationsUpdated).toBe(0);
    expect(result.skipped.map((s) => s.reason).join(" ")).toMatch(/already collected/);
  });
});
