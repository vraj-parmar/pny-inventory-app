import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Looking somebody up must not change anything.
 *
 * A volunteer reported that searching a SID on the Desk page checked a costume
 * out. It does not — but that was not obvious from the outside, because the
 * collect screen used to arrive with everything already ticked, so the walk
 * from "who is this?" to "committed" was two taps with nothing to untick. Four
 * collections were left stranded in AWAITING_HANDOVER on the first day of the
 * festival.
 *
 * The pre-selection is gone. This pins the other half: that every read on the
 * path from the Desk page to the collect screen really is a read. It is the
 * kind of property that rots silently — somebody adds a "mark as seen", or a
 * lazy backfill, or an audit row, and nothing fails until stock is wrong.
 *
 * It asserts against the three things that would move if anything wrote:
 * `collectedAt` on the allocation, the number of check-out transactions, and
 * `Item.onLoanQty`.
 */

const TEST_USER_ID = "test-user-readonly";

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
const { lookupBySid } = await import("@/lib/services/people");
const { getPersonDesk } = await import("@/lib/services/desk");
const { getOpenCollectionFor } = await import("@/lib/services/collect");

const SUFFIX = Date.now().toString(36);
const SID = `RO${SUFFIX}`;

let personId = "";
let itemId = "";
let eventId = "";
let allocationId = "";

interface Snapshot {
  collectedAt: Date | null;
  transactions: number;
  onLoanQty: number;
  allocations: number;
}

async function snapshot(): Promise<Snapshot> {
  const [allocation, transactions, item, allocations] = await Promise.all([
    db.costumeAllocation.findUniqueOrThrow({
      where: { id: allocationId },
      select: { collectedAt: true },
    }),
    db.checkoutTransaction.count({ where: { personId } }),
    db.item.findUniqueOrThrow({ where: { id: itemId }, select: { onLoanQty: true } }),
    db.costumeAllocation.count({ where: { personId } }),
  ]);
  return {
    collectedAt: allocation.collectedAt,
    transactions,
    onLoanQty: item.onLoanQty,
    allocations,
  };
}

beforeAll(async () => {
  await db.user.upsert({
    where: { id: TEST_USER_ID },
    create: {
      id: TEST_USER_ID,
      email: `readonly-${SUFFIX}@example.invalid`,
      role: "OWNER",
      genderScope: "BOTH",
      isActive: true,
    },
    update: { role: "OWNER", genderScope: "BOTH", isActive: true },
  });

  const max = await db.item.aggregate({ where: { type: "COSTUME" }, _max: { seq: true } });
  const seq = (max._max.seq ?? 0) + 19_000;
  itemId = (
    await db.item.create({
      data: { code: `C-${seq}`, type: "COSTUME", seq, name: "Read-only probe", totalQty: 4 },
    })
  ).id;

  personId = (
    await db.person.create({
      data: { sid: SID, firstName: "Read", surname: "Only", gender: "GENTS" },
    })
  ).id;
  await db.personContact.create({ data: { personId, phone: "07700 900123" } });

  eventId = (
    await db.event.create({
      data: { code: `RO-${SUFFIX}`, name: `Read only ${SUFFIX}`, date: new Date("2026-09-02") },
    })
  ).id;

  allocationId = (
    await db.costumeAllocation.create({ data: { eventId, personId, itemId } })
  ).id;
});

afterAll(async () => {
  await db.costumeAllocation.deleteMany({ where: { personId } });
  await db.personContact.deleteMany({ where: { personId } });
  await db.person.deleteMany({ where: { id: personId } });
  await db.event.deleteMany({ where: { id: eventId } });
  await db.item.deleteMany({ where: { id: itemId } });
  await db.user.deleteMany({ where: { id: TEST_USER_ID } });
  await db.$disconnect();
});

describe("the path from the Desk page to the collect screen", () => {
  it("writes NOTHING, however many times it is walked", async () => {
    const before = await snapshot();
    expect(before.collectedAt).toBeNull();
    expect(before.transactions).toBe(0);

    // Exactly what a volunteer does when they are only trying to find somebody:
    // type the SID, land on their page, tap through to Collect. Twice, because
    // "it happened the second time" is how these reports usually arrive.
    for (let i = 0; i < 2; i++) {
      const found = await lookupBySid(SID);
      expect(found.sid).toBe(SID);

      const desk = await getPersonDesk(SID);
      expect(desk).not.toBeNull();
      // The collect page renders this to decide which screen to show.
      expect(await getOpenCollectionFor(personId)).toBeNull();
    }

    const after = await snapshot();
    expect(after).toEqual(before);
  });

  it("still shows the costume as due, rather than quietly collected", async () => {
    const desk = await getPersonDesk(SID);
    const event = desk!.due.find((e) => e.eventId === eventId);

    // The allocation is still THERE and still uncollected — which is the whole
    // point. A read path that hid it would look identical to one that took it.
    expect(event).toBeDefined();
    expect(event!.costumes.map((c) => c.itemId)).toContain(itemId);
    expect((await snapshot()).collectedAt).toBeNull();
  });

  it("reveals the number without recording that it was read", async () => {
    /**
     * Reading a number is deliberately not audited any more — the desk must
     * check it on every collection and cannot check what it may not see. This
     * asserts the decision holds, so nobody reinstates a row per lookup and
     * buries the entries that matter.
     */
    const auditBefore = await db.auditLog.count();
    const desk = await getPersonDesk(SID);
    expect(desk!.person.phone).toBe("07700 900123");
    expect(await db.auditLog.count()).toBe(auditBefore);
  });
});
