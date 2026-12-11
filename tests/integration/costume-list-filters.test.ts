import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * The costume allocation list, as a call list.
 *
 * Chasing people who have not collected was being done by typing SIDs into the
 * Desk search, which is a phone book it was never meant to be. The work belongs
 * on this screen — but the screen could not answer "who has not collected?",
 * because unlike the box list it had no collected filter at all: `collectedAt`
 * was selected and shown as a badge, and there was no way to narrow to it.
 *
 * These pin the three things that make it usable for that job, and the one that
 * keeps it safe now that it carries phone numbers.
 */

const TEST_USER_ID = "test-user-costume-list";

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
const { listCostumeAllocations } = await import("@/lib/services/costumes");

const SUFFIX = Date.now().toString(36);
const sid = (n: string) => `CL${n}${SUFFIX}`;

let eventId = "";
let itemId = "";
const person: Record<string, string> = {};

beforeAll(async () => {
  await db.user.upsert({
    where: { id: TEST_USER_ID },
    create: {
      id: TEST_USER_ID,
      email: `clist-${SUFFIX}@example.invalid`,
      role: "OWNER",
      genderScope: "BOTH",
      isActive: true,
    },
    update: { role: "OWNER", genderScope: "BOTH", isActive: true },
  });

  const max = await db.item.aggregate({ where: { type: "COSTUME" }, _max: { seq: true } });
  const seq = (max._max.seq ?? 0) + 21_000;
  itemId = (
    await db.item.create({
      data: { code: `C-${seq}`, type: "COSTUME", seq, name: "List probe", totalQty: 9 },
    })
  ).id;

  eventId = (
    await db.event.create({
      data: { code: `CL-${SUFFIX}`, name: `List ${SUFFIX}`, date: new Date("2026-09-02") },
    })
  ).id;

  // GOT: a gents person who has collected. WAITING: a gents person who has not,
  // with a number. SHE: a ladies person who has not, so scoping can be tested.
  for (const [key, gender] of [["GOT", "GENTS"], ["WAITING", "GENTS"], ["SHE", "LADIES"]] as const) {
    const p = await db.person.create({
      data: { sid: sid(key), firstName: key, surname: "List", gender },
    });
    person[key] = p.id;
    await db.personContact.create({ data: { personId: p.id, phone: `07700 9001${key.length}0` } });
    await db.costumeAllocation.create({
      data: {
        eventId,
        personId: p.id,
        itemId,
        ...(key === "GOT" ? { collectedAt: new Date(), collectedByPersonId: p.id } : {}),
      },
    });
  }
});

afterAll(async () => {
  await db.costumeAllocation.deleteMany({ where: { eventId } });
  await db.personContact.deleteMany({ where: { personId: { in: Object.values(person) } } });
  await db.person.deleteMany({ where: { id: { in: Object.values(person) } } });
  await db.event.deleteMany({ where: { id: eventId } });
  await db.item.deleteMany({ where: { id: itemId } });
  await db.user.deleteMany({ where: { id: TEST_USER_ID } });
  await db.$disconnect();
});

/** Generic, so filtering does not erase the row type the assertions need. */
const forEvent = <T extends { eventId: string }>(rows: T[]): T[] =>
  rows.filter((r) => r.eventId === eventId);

describe("filtering by whether it has been collected", () => {
  it("finds only the people still to come", async () => {
    const list = await listCostumeAllocations({ eventId, state: "uncollected" });
    const names = forEvent(list.rows).map((r) => r.personName);
    expect(names).toHaveLength(2);
    expect(names.join(" ")).toContain("WAITING");
    expect(names.join(" ")).not.toContain("GOT");
  });

  it("finds only the people who have been", async () => {
    const list = await listCostumeAllocations({ eventId, state: "collected" });
    const names = forEvent(list.rows).map((r) => r.personName);
    expect(names).toHaveLength(1);
    expect(names[0]).toContain("GOT");
  });

  it("defaults to everybody, so the screen stays a record and not a to-do list", async () => {
    expect(forEvent((await listCostumeAllocations({ eventId })).rows)).toHaveLength(3);
    expect(forEvent((await listCostumeAllocations({ eventId, state: "all" })).rows)).toHaveLength(3);
  });
});

describe("the number to ring", () => {
  it("comes back on the row", async () => {
    const list = await listCostumeAllocations({ eventId, state: "uncollected" });
    const waiting = forEvent(list.rows).find((r) => r.personName.includes("WAITING"));
    // Verbatim, exactly as stored — the screen reads it back and copies it.
    expect(waiting!.phone).toBe("07700 900170");
  });

  it("is null rather than absent when there is none, so the screen can say so", async () => {
    const p = await db.person.create({
      data: { sid: sid("NOPHONE"), firstName: "NoPhone", surname: "List", gender: "GENTS" },
    });
    person["NOPHONE"] = p.id;
    await db.costumeAllocation.create({ data: { eventId, personId: p.id, itemId } });

    const list = await listCostumeAllocations({ eventId, state: "uncollected" });
    const row = forEvent(list.rows).find((r) => r.personName.includes("NoPhone"));
    expect(row).toBeDefined();
    expect(row!.phone).toBeNull();
  });
});

describe("gender scope", () => {
  it("hides people outside the actor's scope, now that rows carry a number", async () => {
    /**
     * This list never scoped: writes did, and the per-person screen did, but
     * the list returned everybody. That mattered little when a row was a name
     * and a costume. It matters once a row is a phone number.
     */
    await db.user.update({ where: { id: TEST_USER_ID }, data: { genderScope: "GENTS" } });
    try {
      const rows = forEvent((await listCostumeAllocations({ eventId })).rows);
      expect(rows.map((r) => r.personName).join(" ")).not.toContain("SHE");
      expect(rows.every((r) => r.gender === "GENTS")).toBe(true);
    } finally {
      await db.user.update({ where: { id: TEST_USER_ID }, data: { genderScope: "BOTH" } });
    }
  });

  it("shows everybody again for an unrestricted actor", async () => {
    const rows = forEvent((await listCostumeAllocations({ eventId })).rows);
    expect(rows.map((r) => r.personName).join(" ")).toContain("SHE");
  });
});
