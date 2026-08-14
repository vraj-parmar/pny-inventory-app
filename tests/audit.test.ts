import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Reading the audit log (docs/13-audit-and-privacy.md).
 *
 * Two things under test: WHO may read it — a flag orthogonal to role, so an
 * admin holds no audit access by virtue of being an admin — and what it does
 * NOT contain. The phone reveal is logged as an event, never with the value;
 * an audit trail that leaks the thing it exists to protect is worse than none.
 */

const session = vi.hoisted(() => ({ userId: "" }));

vi.mock("@/lib/auth", () => ({
  auth: async () => ({ user: { id: session.userId } }),
  signIn: async () => undefined,
  signOut: async () => undefined,
  handlers: {},
}));

const { db } = await import("@/lib/db");
const { getAuditOverview, listAuditActors, searchAudit } = await import(
  "@/lib/services/audit-view"
);
const { revealPhone } = await import("@/lib/services/people");

const SUFFIX = Date.now().toString(36);
const OWNER = `test-aud-owner-${SUFFIX}`;
const AUDITOR = `test-aud-auditor-${SUFFIX}`;
const ADMIN = `test-aud-admin-${SUFFIX}`;
const VOLUNTEER = `test-aud-vol-${SUFFIX}`;

const PHONE = "+33 6 99 88 77 66";
const SID = `T-AUD-${SUFFIX}`;
let personId = "";

beforeAll(async () => {
  const users = [
    [OWNER, "OWNER", false],
    [AUDITOR, "VOLUNTEER", true],
    [ADMIN, "ADMIN", false],
    [VOLUNTEER, "VOLUNTEER", false],
  ] as const;

  for (const [id, role, isAuditor] of users) {
    await db.user.upsert({
      where: { id },
      create: {
        id,
        email: `${id}@example.invalid`,
        role,
        genderScope: "BOTH",
        isAuditor,
        isActive: true,
      },
      update: { role, isAuditor, genderScope: "BOTH", isActive: true },
    });
  }

  const person = await db.person.create({
    data: {
      sid: SID,
      firstName: "Audit",
      surname: "Probe",
      gender: "GENTS",
      contact: { create: { phone: PHONE } },
    },
  });
  personId = person.id;
});

afterAll(async () => {
  await db.personContact.deleteMany({ where: { personId } });
  await db.person.deleteMany({ where: { id: personId } });
  await db.user.deleteMany({
    where: { id: { in: [OWNER, AUDITOR, ADMIN, VOLUNTEER] } },
  });
  await db.$disconnect();
});

function as(userId: string): void {
  session.userId = userId;
}

describe("who may read the audit log", () => {
  it("lets an owner read it, implicitly", async () => {
    as(OWNER);
    await expect(searchAudit({})).resolves.toBeDefined();
    await expect(getAuditOverview()).resolves.toBeDefined();
  });

  it("lets a volunteer with the auditor flag read it", async () => {
    as(AUDITOR);

    // Audit access is orthogonal to role: the flag alone is enough, and it is
    // the only thing that is.
    await expect(searchAudit({})).resolves.toBeDefined();
  });

  it("refuses an ADMIN who is not an auditor", async () => {
    as(ADMIN);

    // Reading the audit log is not "more of" the same authority. An admin has
    // no business in here by virtue of being an admin.
    await expect(searchAudit({})).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(getAuditOverview()).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(listAuditActors()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("refuses a plain volunteer", async () => {
    as(VOLUNTEER);
    await expect(searchAudit({})).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("privacy", () => {
  it("records a phone reveal as an event, never with the number", async () => {
    as(VOLUNTEER);
    const revealed = await revealPhone({ sid: SID, context: "a test" });
    // Sanity: the caller really did get the number.
    expect(revealed.phone).toBe(PHONE);

    as(OWNER);
    const result = await searchAudit({ action: "PHONE_REVEALED", subjectSid: SID });

    expect(result.entries.length).toBeGreaterThan(0);

    // The whole page, summary and payload alike, must not carry the value.
    const serialised = JSON.stringify(result.entries);
    expect(serialised).not.toContain(PHONE);
    expect(serialised).not.toContain("99 88 77 66");
    expect(serialised).not.toContain("+33");
  });

  it("still records WHO revealed it and WHOSE number", async () => {
    as(OWNER);

    const result = await searchAudit({ action: "PHONE_REVEALED", subjectSid: SID });
    const entry = result.entries[0];

    expect(entry?.actorUserId).toBe(VOLUNTEER);
    expect(entry?.subjectPersonSid).toBe(SID);
  });
});

describe("filters", () => {
  it("narrows by action group", async () => {
    as(OWNER);

    const result = await searchAudit({ group: "contact" });
    expect(
      result.entries.every((entry) =>
        ["PHONE_REVEALED", "PHONE_ADDED", "PHONE_UPDATED"].includes(entry.action),
      ),
    ).toBe(true);
  });

  it("lets a specific action win over its group", async () => {
    as(OWNER);

    const result = await searchAudit({ group: "checkout", action: "PHONE_REVEALED" });
    expect(result.entries.every((entry) => entry.action === "PHONE_REVEALED")).toBe(true);
  });

  it("narrows by subject SID", async () => {
    as(OWNER);

    const result = await searchAudit({ subjectSid: SID });
    expect(result.entries.length).toBeGreaterThan(0);
    expect(result.entries.every((entry) => entry.subjectPersonSid === SID)).toBe(true);
  });

  it("clamps a page past the end", async () => {
    as(OWNER);

    const result = await searchAudit({ page: 99_999 });
    const lastPage = Math.max(1, Math.ceil(result.total / result.pageSize));

    expect(result.page).toBe(lastPage);
  });

  it("orders by id, not by timestamp", async () => {
    as(OWNER);

    const result = await searchAudit({});
    const ids = result.entries.map((entry) => BigInt(entry.id));

    // Sequence must never depend on clock skew between serverless instances.
    for (let i = 1; i < ids.length; i++) {
      expect(ids[i - 1]! > ids[i]!).toBe(true);
    }
  });
});

describe("overview", () => {
  it("counts today's phone reveals — the query this screen exists for", async () => {
    as(OWNER);

    const overview = await getAuditOverview();
    expect(overview.phoneRevealsToday).toBeGreaterThan(0);
  });
});
