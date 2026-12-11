import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * The chasing list.
 *
 * Two ways this goes wrong and neither of them throws:
 *
 *   Showing GROSS instead of still owed. v1 did exactly this and told people
 *   they owed things they had already handed back — the worst bug it had,
 *   because it destroyed trust in every other number on the screen.
 *
 *   Chasing somebody for units sitting in the end-of-day queue. Those are
 *   physically back; the desk is just waiting to count them.
 *
 * So the arithmetic is asserted directly, at each stage of a loan's life.
 */

const TEST_USER_ID = "test-user-owed";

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
const { getStillOwed } = await import("@/lib/services/owed");
const { submitReturn } = await import("@/lib/services/returns");
const { today } = await import("@/lib/dates");

const SUFFIX = Date.now().toString(36);
const sid = (n: string) => `O${n}${SUFFIX}`;

const person: Record<string, string> = {};
let prop = "";
let costume = "";
let boxId = "";
let eventId = "";

/** A loan due on a given date, so the urgency grouping can be pinned. */
async function lend(key: string, qty: number, due: string, withBox = false, itemId = "", evId?: string) {
  const row = await db.person.create({
    data: { sid: sid(key), firstName: "Owed", surname: key, gender: "GENTS" },
  });
  person[key] = row.id;

  await db.checkoutTransaction.create({
    data: {
      requestId: randomUUID(),
      personId: row.id,
      performedByUserId: TEST_USER_ID,
      status: "COMPLETED",
      ...(evId ? { eventId: evId } : {}),
      lines: {
        create: [
          {
            personId: row.id,
            itemId: itemId || prop,
            qty,
            ...(withBox ? { boxId } : {}),
            expectedReturnDate: new Date(`${due}T00:00:00Z`),
          },
        ],
      },
    },
  });
  return row.id;
}

function rowsFor(owed: Awaited<ReturnType<typeof getStillOwed>>, key: string) {
  return [...owed.overdue, ...owed.dueToday, ...owed.tomorrow, ...owed.later].filter(
    (r) => r.sid === sid(key),
  );
}

function shift(days: number): string {
  const d = new Date(`${today()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

beforeAll(async () => {
  await db.user.upsert({
    where: { id: TEST_USER_ID },
    create: {
      id: TEST_USER_ID,
      email: `owed-${SUFFIX}@example.invalid`,
      role: "OWNER",
      genderScope: "BOTH",
      isActive: true,
    },
    update: { role: "OWNER", genderScope: "BOTH", isActive: true },
  });

  const max = await db.item.aggregate({ where: { type: "PROP" }, _max: { seq: true } });
  const seq = (max._max.seq ?? 0) + 7000;
  prop = (
    await db.item.create({
      data: { code: `P-${seq}`, type: "PROP", seq, name: "Owed probe", totalQty: 100 },
    })
  ).id;

  const cmax = await db.item.aggregate({ where: { type: "COSTUME" }, _max: { seq: true } });
  const cseq = (cmax._max.seq ?? 0) + 7000;
  costume = (
    await db.item.create({
      data: { code: `C-${cseq}`, type: "COSTUME", seq: cseq, name: "Owed costume probe", totalQty: 100 },
    })
  ).id;

  eventId = (
    await db.event.create({
      data: { code: `OWED-${SUFFIX}`, name: `Owed ${SUFFIX}`, date: new Date("2026-09-02") },
    })
  ).id;

  const lead = await db.person.create({
    data: { sid: sid("BOX"), firstName: "Owed", surname: "BoxLead", gender: "GENTS" },
  });
  person["BOX"] = lead.id;
  boxId = (
    await db.box.create({
      data: { eventId, label: `O-${SUFFIX}`, leadPersonId: lead.id, isPacked: true },
    })
  ).id;
});

afterAll(async () => {
  const ids = Object.values(person);
  await db.returnTransaction.deleteMany({ where: { performedByUserId: TEST_USER_ID } });
  await db.checkoutLine.deleteMany({
    where: { transaction: { performedByUserId: TEST_USER_ID } },
  });
  await db.checkoutTransaction.deleteMany({ where: { performedByUserId: TEST_USER_ID } });
  await db.box.deleteMany({ where: { id: boxId } });
  await db.person.deleteMany({ where: { id: { in: ids } } });
  await db.event.deleteMany({ where: { id: eventId } });
  await db.item.deleteMany({ where: { id: { in: [prop, costume] } } });
  await db.user.deleteMany({ where: { id: TEST_USER_ID } });
  await db.$disconnect();
});

describe("urgency grouping", () => {
  it("sorts by how late it is, using the SERVER's today", async () => {
    await lend("LATE", 1, shift(-3));
    await lend("NOW", 1, shift(0));
    await lend("SOON", 1, shift(1));
    await lend("FAR", 1, shift(9));

    const owed = await getStillOwed();
    expect(owed.today).toBe(today());
    expect(owed.overdue.some((r) => r.sid === sid("LATE"))).toBe(true);
    expect(owed.dueToday.some((r) => r.sid === sid("NOW"))).toBe(true);
    expect(owed.tomorrow.some((r) => r.sid === sid("SOON"))).toBe(true);
    expect(owed.later.some((r) => r.sid === sid("FAR"))).toBe(true);
  });

  it("counts the days late", async () => {
    const owed = await getStillOwed();
    const row = owed.overdue.find((r) => r.sid === sid("LATE"))!;
    expect(row.daysOverdue).toBe(3);

    // Not yet due is never "negative days late".
    expect(owed.later.find((r) => r.sid === sid("FAR"))!.daysOverdue).toBe(0);
  });
});

describe("the number is STILL OWED, never gross", () => {
  it("drops as things come back, rather than showing what was taken", async () => {
    await lend("PART", 5, shift(-1));
    expect(rowsFor(await getStillOwed(), "PART")[0]?.units).toBe(5);

    await submitReturn({
      requestId: randomUUID(),
      personId: person["PART"]!,
      lines: [{ itemId: prop, qtyGood: 2, qtyDamaged: 0, qtyLost: 0 }],
    });

    /**
     * 3, not 5. Gross would say 5 and tell somebody they owe two items that
     * are sitting on the desk in front of the person saying it.
     */
    expect(rowsFor(await getStillOwed(), "PART")[0]?.units).toBe(3);
  });

  it("does not chase for units waiting on the end-of-day check", async () => {
    await lend("ALL", 2, shift(-1));
    await submitReturn({
      requestId: randomUUID(),
      personId: person["ALL"]!,
      lines: [{ itemId: prop, qtyGood: 2, qtyDamaged: 0, qtyLost: 0 }],
    });

    // Physically back. The desk is only waiting to count them.
    expect(rowsFor(await getStillOwed(), "ALL")).toHaveLength(0);
  });

  it("counts damaged and lost as settled, not as owed", async () => {
    await lend("BROKE", 2, shift(-1));
    await submitReturn({
      requestId: randomUUID(),
      personId: person["BROKE"]!,
      lines: [{ itemId: prop, qtyGood: 0, qtyDamaged: 1, qtyLost: 1 }],
    });
    expect(rowsFor(await getStillOwed(), "BROKE")).toHaveLength(0);
  });
});

describe("rows are boxes, because that is the conversation", () => {
  it("names the box and its event", async () => {
    await db.checkoutTransaction.create({
      data: {
        requestId: randomUUID(),
        personId: person["BOX"]!,
        performedByUserId: TEST_USER_ID,
        status: "COMPLETED",
        lines: {
          create: [
            {
              personId: person["BOX"]!,
              itemId: prop,
              boxId,
              qty: 2,
              expectedReturnDate: new Date(`${shift(-2)}T00:00:00Z`),
            },
          ],
        },
      },
    });

    const row = rowsFor(await getStillOwed(), "BOX")[0]!;
    expect(row.boxId).toBe(boxId);
    expect(row.boxLabel).toBeTruthy();
    expect(row.eventName).toContain("Owed");
  });

  it("keeps loose items separate from a box", async () => {
    // The same person, same prop, one lot from a box and one taken loose.
    await db.checkoutTransaction.create({
      data: {
        requestId: randomUUID(),
        personId: person["BOX"]!,
        performedByUserId: TEST_USER_ID,
        status: "COMPLETED",
        lines: {
          create: [
            {
              personId: person["BOX"]!,
              itemId: prop,
              qty: 1,
              expectedReturnDate: new Date(`${shift(-2)}T00:00:00Z`),
            },
          ],
        },
      },
    });

    const rows = rowsFor(await getStillOwed(), "BOX");
    expect(rows).toHaveLength(2);
    expect(rows.filter((r) => r.boxId === null)).toHaveLength(1);
    expect(rows.filter((r) => r.boxId === boxId)).toHaveLength(1);
  });
});

describe("privacy and scope", () => {
  it("carries the number, because ringing them is the whole point", async () => {
    const rows = rowsFor(await getStillOwed(), "LATE");
    const row = rows[0]!;
    // The number IS carried now: chasing is the only action this list offers,
    // and a tap-to-reveal put a step in front of it. Access to the screen is
    // the control, and CHANGING a number is still audited.
    expect(row.phone).toBeNull();
    expect(Object.keys(row)).toContain("phone");
  });

  it("shows only the caller's gender scope", async () => {
    const ladies = await db.person.create({
      data: { sid: sid("LADY"), firstName: "Owed", surname: "Lady", gender: "LADIES" },
    });
    person["LADY"] = ladies.id;
    await db.checkoutTransaction.create({
      data: {
        requestId: randomUUID(),
        personId: ladies.id,
        performedByUserId: TEST_USER_ID,
        status: "COMPLETED",
        lines: {
          create: [
            {
              personId: ladies.id,
              itemId: prop,
              qty: 1,
              expectedReturnDate: new Date(`${shift(-1)}T00:00:00Z`),
            },
          ],
        },
      },
    });

    expect(rowsFor(await getStillOwed(), "LADY")).toHaveLength(1);

    await db.user.update({ where: { id: TEST_USER_ID }, data: { genderScope: "GENTS" } });
    try {
      expect(rowsFor(await getStillOwed(), "LADY")).toHaveLength(0);
      // And the gents are still there, so this is scoping and not an empty list.
      expect(rowsFor(await getStillOwed(), "LATE")).toHaveLength(1);
    } finally {
      await db.user.update({ where: { id: TEST_USER_ID }, data: { genderScope: "BOTH" } });
    }
  });
});

describe("filtering", () => {
  it("narrows by SID and by name without changing the arithmetic", async () => {
    const bySid = await getStillOwed({ sid: sid("LATE") });
    expect(rowsFor(bySid, "LATE")).toHaveLength(1);
    expect(rowsFor(bySid, "NOW")).toHaveLength(0);

    const byName = await getStillOwed({ name: "Owed" });
    expect(rowsFor(byName, "LATE").length).toBeGreaterThan(0);
  });
});

describe("a line says whether it is a costume or a prop", () => {
  /**
   * The export splits the list on this, and "who still has a costume?" is the
   * question the desk asks at the end of a day. It is selected in a RAW query,
   * whose row type is asserted rather than checked — so dropping the column
   * from the SELECT compiles, runs, and quietly labels all 165 costumes as
   * props. Nothing else in the suite reads the field, so nothing else fails.
   */
  it("reports COSTUME for a costume and PROP for a prop", async () => {
    await lend("TYPEP", 1, shift(-1));
    await lend("TYPEC", 1, shift(-1), false, costume);

    const owed = await getStillOwed();
    const propLine = rowsFor(owed, "TYPEP")[0]?.lines[0];
    const costumeLine = rowsFor(owed, "TYPEC")[0]?.lines[0];

    expect(propLine?.type).toBe("PROP");
    expect(costumeLine?.type).toBe("COSTUME");
  });
});

describe("a line names the day it was collected for", () => {
  /**
   * The export has an Event column and this is where it comes from.
   *
   * It must be the CHECK-OUT's event, not the box's: a costume has no box, so
   * the row-level `eventName` is null for every costume — which is most of
   * this list. Selected in a raw query whose row type is asserted rather than
   * checked, so a dropped column would compile, run, and silently blank the
   * column for everyone.
   */
  it("uses the check-out's event, even with no box", async () => {
    await lend("EVC", 1, shift(-1), false, costume, eventId);

    const owed = await getStillOwed();
    const row = rowsFor(owed, "EVC")[0];

    expect(row?.boxId).toBeNull();
    expect(row?.eventName).toBeNull();          // the box's event: absent
    expect(row?.lines[0]?.eventName).toBe(`Owed ${SUFFIX}`); // the check-out's
  });

  it("is null when the check-out records no event", async () => {
    await lend("EVN", 1, shift(-1));

    const owed = await getStillOwed();
    expect(rowsFor(owed, "EVN")[0]?.lines[0]?.eventName).toBeNull();
  });
});
