import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Temporary SIDs (FR-11a), and the hard block they are an exception to.
 *
 * The directory being authoritative is the app's oldest rule and had **no test
 * at all** — `lookupBySid` was never exercised with an unknown SID, and the
 * `PERSON_LOOKUP_OUT_OF_SCOPE` audit branch was unverified. Adding an override
 * to an untested rule would have been the wrong order, so the rule is pinned
 * down here first and the exception tested against it.
 */

const session = vi.hoisted(() => ({ userId: "" }));

vi.mock("@/lib/auth", () => ({
  auth: async () => ({ user: { id: session.userId } }),
  signIn: async () => undefined,
  signOut: async () => undefined,
  handlers: {},
}));

const { db } = await import("@/lib/db");
const {
  createTemporaryPerson,
  listTemporaryPeople,
  lookupBySid,
  retirePerson,
} = await import("@/lib/services/people");
const { isTemporarySidFormat } = await import("@/lib/temporary-sid");

const SUFFIX = Date.now().toString(36);
const OWNER = `test-tmp-owner-${SUFFIX}`;
const ADMIN = `test-tmp-admin-${SUFFIX}`;
const LADIES_ADMIN = `test-tmp-ladmin-${SUFFIX}`;
const VOLUNTEER = `test-tmp-vol-${SUFFIX}`;
const EOD = `test-tmp-eod-${SUFFIX}`;

const USERS = [OWNER, ADMIN, LADIES_ADMIN, VOLUNTEER, EOD];
const issued: string[] = [];
const ids = { gentsPerson: "", item: "", transaction: "" };

const details = {
  firstName: "Walkin",
  surname: "Visitor",
  gender: "GENTS" as const,
  phone: "+33 6 55 44 33 22",
  email: `walkin-${SUFFIX}@example.invalid`,
  reason: "Arrived with the coach party, not on the roster",
};

beforeAll(async () => {
  const users = [
    [OWNER, "OWNER", "BOTH"],
    [ADMIN, "ADMIN", "BOTH"],
    [LADIES_ADMIN, "ADMIN", "LADIES"],
    [VOLUNTEER, "VOLUNTEER", "BOTH"],
    [EOD, "EOD_CHECKER", "BOTH"],
  ] as const;

  for (const [id, role, genderScope] of users) {
    await db.user.upsert({
      where: { id },
      create: { id, email: `${id}@example.invalid`, role, genderScope, isActive: true },
      update: { role, genderScope, isActive: true },
    });
  }

  const person = await db.person.create({
    data: {
      sid: `TEST-TMP-G-${SUFFIX}`,
      firstName: "Real",
      surname: "Directory",
      gender: "GENTS",
    },
  });
  ids.gentsPerson = person.id;

  const max = await db.item.aggregate({ where: { type: "PROP" }, _max: { seq: true } });
  const base = (max._max.seq ?? 0) + 9000;
  const item = await db.item.create({
    data: {
      code: `P-${base}`, type: "PROP", seq: base, name: "Temp probe",
      totalQty: 10,
    },
  });
  ids.item = item.id;
});

afterAll(async () => {
  if (ids.transaction) {
    await db.checkoutLine.deleteMany({ where: { transactionId: ids.transaction } });
    await db.checkoutTransaction.deleteMany({ where: { id: ids.transaction } });
  }
  const people = await db.person.findMany({
    where: { sid: { in: issued } },
    select: { id: true },
  });
  const personIds = [...people.map((p) => p.id), ids.gentsPerson];
  await db.personContact.deleteMany({ where: { personId: { in: personIds } } });
  await db.person.deleteMany({ where: { id: { in: personIds } } });
  await db.item.deleteMany({ where: { id: ids.item } });
  await db.user.deleteMany({ where: { id: { in: USERS } } });
  await db.$disconnect();
});

function as(userId: string): void {
  session.userId = userId;
}

/** Records the SID so cleanup can find it whatever the test did. */
async function issue(overrides: Partial<typeof details> = {}) {
  const result = await createTemporaryPerson({ ...details, ...overrides });
  issued.push(result.sid);
  return result;
}

describe("the hard block it is an exception to", () => {
  it("refuses an unknown SID with the indistinguishable not-found", async () => {
    as(VOLUNTEER);
    // The rule that had no test. Absent, inactive and out-of-scope must all
    // produce the SAME error, or the difference leaks membership.
    await expect(lookupBySid("NO-SUCH-SID-AT-ALL")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("gives a scoped volunteer the same answer for an out-of-scope SID", async () => {
    as(LADIES_ADMIN);
    // The person exists and is GENTS. A LADIES-scoped caller must not be able
    // to tell that apart from a mistyped SID.
    await expect(lookupBySid(`TEST-TMP-G-${SUFFIX}`)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("audits the out-of-scope reach but not the plain miss", async () => {
    as(LADIES_ADMIN);
    const missBefore = await db.auditLog.count({
      where: { action: "PERSON_LOOKUP_OUT_OF_SCOPE", actorUserId: LADIES_ADMIN },
    });

    await expect(lookupBySid("STILL-NOT-A-SID")).rejects.toThrow();
    const afterMiss = await db.auditLog.count({
      where: { action: "PERSON_LOOKUP_OUT_OF_SCOPE", actorUserId: LADIES_ADMIN },
    });
    // A mistyped SID is not a breach and must not be logged.
    expect(afterMiss).toBe(missBefore);

    await expect(lookupBySid(`TEST-TMP-G-${SUFFIX}`)).rejects.toThrow();
    const afterReach = await db.auditLog.count({
      where: { action: "PERSON_LOOKUP_OUT_OF_SCOPE", actorUserId: LADIES_ADMIN },
    });
    // Reaching into the other list is.
    expect(afterReach).toBe(missBefore + 1);
  });
});

describe("who may issue one", () => {
  it("refuses a volunteer — the desk is where people get invented", async () => {
    as(VOLUNTEER);
    await expect(createTemporaryPerson(details)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("refuses an EoD checker", async () => {
    as(EOD);
    await expect(createTemporaryPerson(details)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("lets an admin and an owner through", async () => {
    as(ADMIN);
    const first = await issue();
    expect(first.sid).toMatch(/^T-\d{4}$/);

    as(OWNER);
    const second = await issue({ firstName: "Second" });
    expect(second.sid).toMatch(/^T-\d{4}$/);
    expect(second.sid).not.toBe(first.sid);
  });

  it("refuses a scoped admin issuing outside their own gender", async () => {
    as(LADIES_ADMIN);
    await expect(createTemporaryPerson({ ...details, gender: "GENTS" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

describe("what it demands", () => {
  it("requires BOTH a phone and an email", async () => {
    as(ADMIN);

    // The override is defensible only because they stay chaseable — they do
    // not know their own SID, so there must be a way to reach them.
    await expect(createTemporaryPerson({ ...details, phone: "" })).rejects.toThrow();
    await expect(createTemporaryPerson({ ...details, email: "" })).rejects.toThrow();
    await expect(
      createTemporaryPerson({ ...details, email: "not-an-address" }),
    ).rejects.toThrow();
  });

  it("requires a reason, which is what makes it reconcilable", async () => {
    as(ADMIN);
    await expect(createTemporaryPerson({ ...details, reason: "" })).rejects.toThrow();
  });
});

describe("the record it leaves", () => {
  it("flags the person and stores both contact details", async () => {
    as(ADMIN);
    const result = await issue({ firstName: "Flagged" });

    const person = await db.person.findUnique({
      where: { sid: result.sid },
      select: { isTemporary: true, isActive: true, contact: true },
    });

    expect(person?.isTemporary).toBe(true);
    expect(person?.isActive).toBe(true);
    expect(person?.contact?.phone).toBe(details.phone);
    expect(person?.contact?.email).toBe(details.email);
  });

  it("audits the reason but never the contact details", async () => {
    as(ADMIN);
    const result = await issue({ firstName: "Audited" });

    const entry = await db.auditLog.findFirst({
      where: { action: "PERSON_TEMPORARY_ISSUED", subjectPersonSid: result.sid },
    });

    expect(entry?.actorUserId).toBe(ADMIN);
    expect(entry?.data).toMatchObject({ reason: details.reason });

    // Why somebody was let through is worth keeping forever. Their phone
    // number and address are not (invariant 20b).
    // AuditLog.id is a bigserial, so the row needs a BigInt-aware replacer.
    const serialised = JSON.stringify(entry, (_key, value) =>
      typeof value === "bigint" ? value.toString() : value,
    );
    expect(serialised).not.toContain(details.phone);
    expect(serialised).not.toContain(details.email);
  });

  it("produces a format that cannot collide with a directory SID", async () => {
    expect(isTemporarySidFormat("T-0001")).toBe(true);
    expect(isTemporarySidFormat("T-9999")).toBe(true);

    // Directory SIDs are numeric; fixtures carry a second hyphen.
    expect(isTemporarySidFormat("99338")).toBe(false);
    expect(isTemporarySidFormat("T-DIR-abc")).toBe(false);
    expect(isTemporarySidFormat("TEST-MAIL-1")).toBe(false);
  });

  it("lists them for reconciliation", async () => {
    as(ADMIN);
    const list = await listTemporaryPeople();

    expect(list.length).toBeGreaterThan(0);
    expect(list.every((p) => p.isTemporary)).toBe(true);
    // Contact details are booleans here, exactly as for a directory person.
    expect(JSON.stringify(list)).not.toContain(details.phone);
    expect(JSON.stringify(list)).not.toContain(details.email);
  });
});

describe("they can then collect", () => {
  it("looks up like anybody else, flagged", async () => {
    as(ADMIN);
    const result = await issue({ firstName: "Collector" });

    const found = await lookupBySid(result.sid);
    expect(found.sid).toBe(result.sid);
    expect(found.isTemporary).toBe(true);
    expect(found.hasPhone).toBe(true);
    expect(found.hasEmail).toBe(true);
  });
});

describe("retiring — the exit that did not exist", () => {
  it("refuses while they still hold something", async () => {
    as(ADMIN);
    const result = await issue({ firstName: "Holder" });
    const person = await db.person.findUnique({ where: { sid: result.sid } });

    /**
     * The loan is written directly rather than through the check-out service.
     * What is under test is the RETIREMENT rule — that somebody holding
     * something cannot be retired — and routing through a second service
     * would couple this test to that one's rebuild for no extra coverage.
     */
    const checkout = await db.checkoutTransaction.create({
      data: {
        requestId: crypto.randomUUID(),
        personId: person!.id,
        performedByUserId: ADMIN,
        status: "AWAITING_HANDOVER",
        lines: {
          create: [
            {
              personId: person!.id,
              itemId: ids.item,
              qty: 1,
              expectedReturnDate: new Date("2026-09-30T00:00:00Z"),
            },
          ],
        },
      },
      select: { id: true },
    });
    ids.transaction = checkout.id;

    // Retiring somebody mid-loan hides them while their items are still out.
    await expect(
      retirePerson({ sid: result.sid, reason: "done" }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });
  });

  it("retires a clean one, and they stop being servable", async () => {
    as(ADMIN);
    const result = await issue({ firstName: "Retiree" });

    await retirePerson({ sid: result.sid, reason: "Matched to directory SID 1234" });

    const person = await db.person.findUnique({ where: { sid: result.sid } });
    expect(person?.isActive).toBe(false);
    // Never deleted — the loans and audit rows referencing them survive.
    expect(person).not.toBeNull();

    await expect(lookupBySid(result.sid)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("refuses a volunteer, and refuses a repeat", async () => {
    as(ADMIN);
    const result = await issue({ firstName: "Twice" });
    await retirePerson({ sid: result.sid, reason: "first" });

    await expect(
      retirePerson({ sid: result.sid, reason: "again" }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });

    as(VOLUNTEER);
    await expect(
      retirePerson({ sid: `TEST-TMP-G-${SUFFIX}`, reason: "nope" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
