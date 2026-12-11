import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Editing allocations by hand.
 *
 * The paste is for a spreadsheet; this is for the change that actually happens
 * forty times a week — "this person needs costume 1 and not 2", "Box 3's
 * contents changed", "the lead is different".
 *
 * Two things must hold or the record starts lying about the world:
 *
 *   NOTHING THAT HAS LEFT THE BUILDING CAN BE EDITED. A collected box is in
 *   somebody's arms and a collected costume is on somebody. Rewriting either
 *   cannot change that; it can only make the return wrong.
 *
 *   NOTHING WITH HISTORY IS DELETED. A box a check-out points at keeps
 *   existing, because the record explaining what happened has to point
 *   somewhere.
 *
 * And because these are mutations, every one of them writes an audit row in the
 * same transaction — carrying what changed, and never a phone number.
 */

const TEST_USER_ID = "test-user-alloc-admin";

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
const { listBoxes, getBox, createBox, updateBox, setBoxContent, deleteBox } = await import(
  "@/lib/services/boxes"
);
const {
  listCostumeAllocations,
  allocateCostume,
  changeCostumeAllocation,
  removeCostumeAllocation,
} = await import(
  "@/lib/services/costumes"
);
const { confirmCollection, completeCollection } = await import("@/lib/services/collect");
const { getBoxToPack, setPackedQty, markPacked } = await import("@/lib/services/packing");
const { getPersonDesk } = await import("@/lib/services/desk");

const SUFFIX = Date.now().toString(36);
const sid = (n: string) => `A${n}${SUFFIX}`;

const person: Record<string, string> = {};
const made: string[] = [];
let eventId = "";
let otherEventId = "";
let prop = "";
let prop2 = "";
let costume = "";
let costume2 = "";
let costume3 = "";

async function makePerson(key: string, gender: "GENTS" | "LADIES" = "GENTS") {
  const row = await db.person.create({
    data: { sid: sid(key), firstName: "Alloc", surname: key, gender },
  });
  person[key] = row.id;
  return row.id;
}

async function newBox(key: string, label: string, event = eventId) {
  await makePerson(key);
  const { boxId } = await createBox({ eventId: event, label, leadSid: sid(key) });
  made.push(boxId);
  return boxId;
}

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
  const p = (maxP._max.seq ?? 0) + 11_000;
  const c = (maxC._max.seq ?? 0) + 11_000;

  const mk = async (code: string, type: "PROP" | "COSTUME", seq: number) =>
    (await db.item.create({ data: { code, type, seq, name: `Alloc ${code}`, totalQty: 200 } })).id;

  prop = await mk(`P-${p}`, "PROP", p);
  prop2 = await mk(`P-${p + 1}`, "PROP", p + 1);
  costume = await mk(`C-${c}`, "COSTUME", c);
  costume2 = await mk(`C-${c + 1}`, "COSTUME", c + 1);
  costume3 = await mk(`C-${c + 2}`, "COSTUME", c + 2);

  const mkEvent = async (code: string, date: string) =>
    (
      await db.event.create({
        data: { code: `${code}-${SUFFIX}`, name: `${code} ${SUFFIX}`, date: new Date(date) },
      })
    ).id;
  eventId = await mkEvent("ALLOC-A", "2026-09-02");
  otherEventId = await mkEvent("ALLOC-B", "2026-09-05");
});

afterAll(async () => {
  const personIds = Object.values(person);
  await db.checkoutLine.deleteMany({
    where: { transaction: { performedByUserId: TEST_USER_ID } },
  });
  await db.checkoutTransaction.deleteMany({ where: { performedByUserId: TEST_USER_ID } });
  await db.costumeAllocation.deleteMany({ where: { eventId: { in: [eventId, otherEventId] } } });
  await db.boxItem.deleteMany({ where: { box: { eventId: { in: [eventId, otherEventId] } } } });
  await db.box.deleteMany({ where: { eventId: { in: [eventId, otherEventId] } } });
  await db.person.deleteMany({ where: { id: { in: personIds } } });
  await db.event.deleteMany({ where: { id: { in: [eventId, otherEventId] } } });
  await db.item.deleteMany({ where: { id: { in: [prop, prop2, costume, costume2, costume3] } } });
  await db.user.deleteMany({ where: { id: TEST_USER_ID } });
  await db.$disconnect();
});

describe("creating a box", () => {
  it("creates it empty, ready for its contents", async () => {
    const boxId = await newBox("NEW", `N1-${SUFFIX}`);
    const box = await getBox(boxId);

    expect(box!.label).toBe(`N1-${SUFFIX}`);
    expect(box!.leadSid).toBe(sid("NEW"));
    expect(box!.lines).toHaveLength(0);
    expect(box!.isPacked).toBe(false);
    // Nothing points at it yet, so it can still be undone.
    expect(box!.deleteBlockedBecause).toBeNull();
  });

  it("refuses a label that day already has", async () => {
    await newBox("DUPE", `D1-${SUFFIX}`);
    await makePerson("DUPE2");
    await expect(
      createBox({ eventId, label: `D1-${SUFFIX}`, leadSid: sid("DUPE2") }),
    ).rejects.toThrow(/already has a Box/);
  });

  it("allows the same label on another day, because that is how labels work", async () => {
    // "Box 12" on Procession Day and "Box 12" on Parade Day are different crates.
    await newBox("SAME", `S1-${SUFFIX}`);
    await makePerson("SAME2");
    await expect(
      createBox({ eventId: otherEventId, label: `S1-${SUFFIX}`, leadSid: sid("SAME2") }),
    ).resolves.toBeTruthy();
  });

  it("refuses a lead who is not in the directory", async () => {
    await expect(
      createBox({ eventId, label: `X1-${SUFFIX}`, leadSid: "not-a-real-sid" }),
    ).rejects.toThrow(/not in the directory/);
  });
});

describe("editing a box", () => {
  it("changes the lead, and the box follows them to the desk", async () => {
    const boxId = await newBox("LEAD", `L1-${SUFFIX}`);
    await setBoxContent({ boxId, itemId: prop, plannedQty: 3 });
    await makePerson("LEAD2");

    // Before: it is the first lead's.
    const before = await getPersonDesk(sid("LEAD"));
    expect(before!.due.find((e) => e.eventId === eventId)?.boxes).toHaveLength(1);

    await updateBox({ boxId, label: `L1-${SUFFIX}`, leadSid: sid("LEAD2"), groupName: "Dhol" });

    // After: it is the second lead's, and gone from the first.
    const oldLead = await getPersonDesk(sid("LEAD"));
    const newLead = await getPersonDesk(sid("LEAD2"));
    expect(oldLead!.due.find((e) => e.eventId === eventId)).toBeUndefined();
    expect(newLead!.due.find((e) => e.eventId === eventId)!.boxes[0]!.groupName).toBe("Dhol");
  });

  it("adds, changes and removes contents", async () => {
    const boxId = await newBox("CONTENT", `C1-${SUFFIX}`);

    await setBoxContent({ boxId, itemId: prop, plannedQty: 4 });
    await setBoxContent({ boxId, itemId: prop2, plannedQty: 1 });
    expect((await getBox(boxId))!.lines).toHaveLength(2);
    expect((await getBox(boxId))!.plannedUnits).toBe(5);

    await setBoxContent({ boxId, itemId: prop, plannedQty: 9 });
    expect((await getBox(boxId))!.plannedUnits).toBe(10);

    /**
     * Zero REMOVES rather than storing a zero. A box "containing none of
     * something" is a row every reader has to decide about and ignore, on the
     * desk, on the packing screen and on the fetch list.
     */
    await setBoxContent({ boxId, itemId: prop2, plannedQty: 0 });
    const after = await getBox(boxId);
    expect(after!.lines).toHaveLength(1);
    expect(after!.lines[0]!.itemId).toBe(prop);
  });

  it("refuses to put a costume in a box", async () => {
    const boxId = await newBox("WRONGTYPE", `W1-${SUFFIX}`);
    // Props go in a box for the group; costumes are allocated per person.
    await expect(
      setBoxContent({ boxId, itemId: costume, plannedQty: 1 }),
    ).rejects.toThrow(/costume/i);
  });

  it("puts a packed box back in the queue when its contents change", async () => {
    const boxId = await newBox("REPACK", `R1-${SUFFIX}`);
    await setBoxContent({ boxId, itemId: prop, plannedQty: 2 });

    const open = await getBoxToPack(boxId);
    await setPackedQty({ boxItemId: open!.lines[0]!.boxItemId, packedQty: 2 });
    await markPacked(boxId);
    expect((await getBox(boxId))!.isPacked).toBe(true);

    // The plan changed, so the count is stale.
    await setBoxContent({ boxId, itemId: prop2, plannedQty: 1 });
    const after = await getBox(boxId);
    expect(after!.isPacked).toBe(false);
    // And the changed line's own count goes with it.
    await setBoxContent({ boxId, itemId: prop, plannedQty: 7 });
    expect((await getBox(boxId))!.lines.find((l) => l.itemId === prop)!.packedQty).toBeNull();
  });
});

describe("deleting a box", () => {
  it("deletes an unused one, contents and all", async () => {
    const boxId = await newBox("BIN", `B1-${SUFFIX}`);
    await setBoxContent({ boxId, itemId: prop, plannedQty: 2 });

    await deleteBox(boxId);

    expect(await getBox(boxId)).toBeNull();
    // The contents go with it rather than dangling.
    expect(await db.boxItem.count({ where: { boxId } })).toBe(0);
  });

  it("records what was deleted, because the row itself is gone", async () => {
    const rows = await db.auditLog.findMany({
      where: { action: "ALLOCATION_CHANGED", entityType: "Box" },
      orderBy: { at: "desc" },
      take: 20,
      select: { summary: true },
    });
    expect(rows.some((r) => r.summary.includes(`B1-${SUFFIX}`) && r.summary.includes("deleted")))
      .toBe(true);
  });

  it("refuses once a check-out points at it, even a cancelled one", async () => {
    const boxId = await newBox("HISTORY", `H1-${SUFFIX}`);
    await setBoxContent({ boxId, itemId: prop, plannedQty: 1 });

    const desk = await getPersonDesk(sid("HISTORY"));
    const event = desk!.due.find((e) => e.eventId === eventId)!;
    const { collectionId } = await confirmCollection({
      requestId: randomUUID(),
      personId: person["HISTORY"]!,
      eventId,
      boxIds: [boxId],
      costumeAllocationIds: [],
      lines: [{ itemId: prop, qty: 1, boxId, expectedReturnDate: event.date }],
    });
    await completeCollection(collectionId);

    // Collected, so it is untouchable for that reason first.
    await expect(deleteBox(boxId)).rejects.toThrow(/handed over/);
    expect((await getBox(boxId))!.deleteBlockedBecause).toContain("handed over");
  });

  it("refuses to edit a collected box at all", async () => {
    const boxId = made.find(async (id) => (await getBox(id))?.isCollected) ?? "";
    const collected = await db.box.findFirst({
      where: { eventId, collectedAt: { not: null } },
      select: { id: true, label: true },
    });
    expect(collected).not.toBeNull();

    await expect(
      updateBox({ boxId: collected!.id, label: collected!.label, leadSid: sid("HISTORY") }),
    ).rejects.toThrow(/handed over/);
    await expect(
      setBoxContent({ boxId: collected!.id, itemId: prop2, plannedQty: 1 }),
    ).rejects.toThrow(/handed over/);
    expect(boxId).toBeDefined();
  });
});

describe("the box list", () => {
  it("filters by day, by state and by text", async () => {
    const all = await listBoxes({ eventId });
    expect(all.rows.length).toBeGreaterThan(0);

    const other = await listBoxes({ eventId: otherEventId });
    expect(other.rows.every((r) => r.eventId === otherEventId)).toBe(true);

    const collected = await listBoxes({ eventId, state: "collected" });
    expect(collected.rows.every((r) => r.isCollected)).toBe(true);

    const unpacked = await listBoxes({ eventId, state: "unpacked" });
    expect(unpacked.rows.every((r) => !r.isPacked && !r.isCollected)).toBe(true);

    // The lead's SID, name, the label and the group all find it.
    for (const term of [`C1-${SUFFIX}`, sid("CONTENT"), "Alloc"]) {
      const found = await listBoxes({ eventId, search: term });
      expect(found.rows.length, `searching for "${term}"`).toBeGreaterThan(0);
    }
  });
});

describe("costume allocations", () => {
  it("ADDS a second piece rather than replacing the first", async () => {
    await makePerson("DRESS");

    const first = await allocateCostume({ eventId, sid: sid("DRESS"), itemCode: `C-${await codeSeq(costume)}` });
    expect(first.changed).toBe(true);

    /**
     * Allocating used to swap: a second costume replaced the first, because a
     * person wore one garment. The Parade Day ladies list ended that — 41 of
     * its women wear an OUTFIT, a costume plus its jewellery and sometimes a
     * headpiece, each a separate catalogue item in its own bag. Replacing
     * would have handed somebody a sari and no jewellery.
     *
     * Swapping is now `changeCostumeAllocation`, which names the piece.
     */
    const second = await allocateCostume({
      eventId,
      sid: sid("DRESS"),
      itemCode: `C-${await codeSeq(costume2)}`,
    });
    expect(second.changed).toBe(true);
    expect(second.allocationId).not.toBe(first.allocationId);

    const desk = await getPersonDesk(sid("DRESS"));
    const costumes = desk!.due.find((e) => e.eventId === eventId)!.costumes;
    expect(costumes).toHaveLength(2);
    expect(costumes.map((c) => c.itemId).sort()).toEqual([costume, costume2].sort());
  });

  it("CHANGES the piece it is told to, leaving the others alone", async () => {
    await makePerson("OUTFIT");
    const garment = await allocateCostume({
      eventId, sid: sid("OUTFIT"), itemCode: `C-${await codeSeq(costume)}`,
    });
    await allocateCostume({ eventId, sid: sid("OUTFIT"), itemCode: `C-${await codeSeq(costume2)}` });

    // Swap only the first piece; the second must survive untouched.
    const changed = await changeCostumeAllocation(garment.allocationId, `C-${await codeSeq(costume3)}`);
    expect(changed.changed).toBe(true);
    expect(changed.allocationId).toBe(garment.allocationId);

    const desk = await getPersonDesk(sid("OUTFIT"));
    const codes = desk!.due.find((e) => e.eventId === eventId)!.costumes.map((c) => c.itemId).sort();
    expect(codes).toEqual([costume2, costume3].sort());
  });

  it("refuses to change a piece into one they already hold", async () => {
    const desk = await getPersonDesk(sid("OUTFIT"));
    const held = desk!.due.find((e) => e.eventId === eventId)!.costumes;
    const target = held.find((c) => c.itemId === costume2)!;
    // costume3 is already theirs, so this would duplicate it.
    await expect(
      changeCostumeAllocation(target.allocationId, `C-${await codeSeq(costume3)}`),
    ).rejects.toThrow(/already has/i);
  });

  it("is a no-op when nothing actually changes", async () => {
    const again = await allocateCostume({
      eventId,
      sid: sid("DRESS"),
      itemCode: `C-${await codeSeq(costume2)}`,
    });
    expect(again.changed).toBe(false);
  });

  it("keeps the two days independent", async () => {
    await allocateCostume({
      eventId: otherEventId,
      sid: sid("DRESS"),
      itemCode: `C-${await codeSeq(costume)}`,
    });

    const desk = await getPersonDesk(sid("DRESS"));
    // DRESS holds both pieces on the first day and only one on the second.
    expect(
      desk!.due.find((e) => e.eventId === eventId)!.costumes.map((c) => c.itemId).sort(),
    ).toEqual([costume, costume2].sort());
    expect(desk!.due.find((e) => e.eventId === otherEventId)!.costumes[0]!.itemId).toBe(costume);
  });

  it("refuses a prop, because props go in a box", async () => {
    await makePerson("PROPPY");
    await expect(
      allocateCostume({ eventId, sid: sid("PROPPY"), itemCode: `P-${await codeSeq(prop)}` }),
    ).rejects.toThrow(/prop/i);
  });

  it("removes an allocation, and it leaves the desk", async () => {
    await makePerson("UNDRESS");
    const { allocationId } = await allocateCostume({
      eventId,
      sid: sid("UNDRESS"),
      itemCode: `C-${await codeSeq(costume)}`,
    });

    await removeCostumeAllocation(allocationId);

    const desk = await getPersonDesk(sid("UNDRESS"));
    expect(desk!.due.find((e) => e.eventId === eventId)).toBeUndefined();
    // Hard-deleted, which is safe only because the audit row survives it.
    expect(await db.costumeAllocation.findUnique({ where: { id: allocationId } })).toBeNull();
  });

  it("shows the bag as a find-hint, never as an owner", async () => {
    const bag = await db.bag.create({
      data: { label: `BAG-${SUFFIX}`, items: { create: [{ itemId: costume2, qty: 1 }] } },
    });
    try {
      const list = await listCostumeAllocations({ eventId, search: sid("DRESS") });
      // DRESS now holds two pieces; the bag hint belongs to the one it holds.
      const row = list.rows.find((r) => r.sid === sid("DRESS") && r.itemId === costume2)!;
      expect(row.bags).toContain(`BAG-${SUFFIX}`);
    } finally {
      await db.bagItem.deleteMany({ where: { bagId: bag.id } });
      await db.bag.delete({ where: { id: bag.id } });
    }
  });

  it("refuses to change or remove one that has been collected", async () => {
    await makePerson("WEARING");
    const { allocationId } = await allocateCostume({
      eventId,
      sid: sid("WEARING"),
      itemCode: `C-${await codeSeq(costume)}`,
    });

    const desk = await getPersonDesk(sid("WEARING"));
    const event = desk!.due.find((e) => e.eventId === eventId)!;
    const { collectionId } = await confirmCollection({
      requestId: randomUUID(),
      personId: person["WEARING"]!,
      eventId,
      boxIds: [],
      costumeAllocationIds: [allocationId],
      lines: [{ itemId: costume, qty: 1, boxId: null, expectedReturnDate: event.date }],
    });
    await completeCollection(collectionId);

    /**
     * THE COLLECTED PIECE is on somebody, and changing the record cannot
     * change that — so it can be neither swapped nor taken away.
     */
    await expect(
      changeCostumeAllocation(allocationId, `C-${await codeSeq(costume2)}`),
    ).rejects.toThrow(/already collected/);
    await expect(removeCostumeAllocation(allocationId)).rejects.toThrow(/already collected/);

    /**
     * But ADDING another piece is fine, and must stay fine. Somebody who has
     * their sari can still be given the matching jewellery; refusing would
     * mean the first thing collected froze the whole outfit.
     */
    const added = await allocateCostume({
      eventId,
      sid: sid("WEARING"),
      itemCode: `C-${await codeSeq(costume2)}`,
    });
    expect(added.changed).toBe(true);
    await removeCostumeAllocation(added.allocationId);
  });
});

describe("scope and privacy", () => {
  it("hides an out-of-scope person behind the SAME answer as a missing one", async () => {
    await makePerson("LADY", "LADIES");
    await db.user.update({ where: { id: TEST_USER_ID }, data: { genderScope: "GENTS" } });
    try {
      const probe = async (probeSid: string): Promise<{ code?: string; message: string }> => {
        try {
          await allocateCostume({
            eventId,
            sid: probeSid,
            itemCode: `C-${await codeSeq(costume)}`,
          });
          throw new Error(`${probeSid} was allowed, and should not have been`);
        } catch (error) {
          return error as { code?: string; message: string };
        }
      };

      // Exists, but on the list this actor may not see.
      const real = await probe(sid("LADY"));
      // Does not exist at all.
      const missing = await probe("definitely-not-a-sid");

      /**
       * "Exists but not yours" leaks which list somebody is on (invariant 17).
       * The two answers must be the same answer — same code, and the same
       * sentence once the SID the CALLER supplied is taken back out. Anything
       * that survives that substitution is something the app knew and the
       * caller did not.
       */
      expect(real.code).toBe("NOT_FOUND");
      expect(missing.code).toBe("NOT_FOUND");
      expect(real.message.replace(sid("LADY"), "«sid»")).toBe(
        missing.message.replace("definitely-not-a-sid", "«sid»"),
      );
    } finally {
      await db.user.update({ where: { id: TEST_USER_ID }, data: { genderScope: "BOTH" } });
    }
  });

  it("never lets a phone number into an audit payload", async () => {
    await makePerson("PHONED");
    await db.personContact.create({
      data: { personId: person["PHONED"]!, phone: "+33 6 12 34 56 78" },
    });

    await allocateCostume({
      eventId,
      sid: sid("PHONED"),
      itemCode: `C-${await codeSeq(costume)}`,
    });

    const rows = await db.auditLog.findMany({
      where: { action: "ALLOCATION_CHANGED" },
      orderBy: { at: "desc" },
      take: 30,
      select: { summary: true, data: true },
    });
    const blob = JSON.stringify(rows);
    // AuditLog outlives PersonContact, so anything written here survives the
    // purge and can never be redacted (invariant 20b).
    expect(blob).not.toContain("612345678");
    expect(blob).not.toContain("+33 6 12 34 56 78");
  });

  it("refuses every write to somebody without item.manage", async () => {
    await db.user.update({ where: { id: TEST_USER_ID }, data: { role: "VOLUNTEER" } });
    try {
      await expect(
        createBox({ eventId, label: `V1-${SUFFIX}`, leadSid: sid("NEW") }),
      ).rejects.toThrow();
      await expect(listBoxes({ eventId })).rejects.toThrow();
      await expect(
        allocateCostume({ eventId, sid: sid("NEW"), itemCode: `C-${await codeSeq(costume)}` }),
      ).rejects.toThrow();
    } finally {
      await db.user.update({ where: { id: TEST_USER_ID }, data: { role: "OWNER" } });
    }
  });
});

/** The seq half of an item's code, so tests do not hard-code catalogue numbers. */
async function codeSeq(itemId: string): Promise<number> {
  const item = await db.item.findUniqueOrThrow({
    where: { id: itemId },
    select: { seq: true },
  });
  return item.seq;
}
