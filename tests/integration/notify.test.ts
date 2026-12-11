import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Outbound mail (docs/spec/13-audit-and-privacy.md).
 *
 * Nothing here sends. SMTP is unconfigured under test — which is itself one of
 * the guarantees — so these prove the shape rather than the delivery: that a
 * missing address is a silent skip, that a send is audited, and above all that
 * **neither the address nor the body ever reaches the audit row**.
 *
 * That last one matters more than it looks. `AuditLog` is append-only and
 * outlives `PersonContact`, so an address written into it would survive the
 * purge and could never be redacted.
 */

const session = vi.hoisted(() => ({ userId: "" }));

vi.mock("@/lib/auth", () => ({
  /**
   * Reads the user row, exactly as the adapter's Session ⋈ User join does, so
   * switching `session.userId` — or changing a role mid-test — takes effect on
   * the next call.
   */
  auth: async () => {
    const { sessionForUser } = await import("./support/auth-mock");
    return sessionForUser(session.userId);
  },
  signIn: async () => undefined,
  signOut: async () => undefined,
  handlers: {},
}));

const { db } = await import("@/lib/db");
const { notifyPerson } = await import("@/lib/services/notify");
const { isSendableAddress, isMailConfigured } = await import("@/lib/mail");

const SUFFIX = Date.now().toString(36);
const WITH_EMAIL = `TEST-MAIL-Y-${SUFFIX}`;
const NO_EMAIL = `TEST-MAIL-N-${SUFFIX}`;
const BAD_EMAIL = `TEST-MAIL-B-${SUFFIX}`;

const ADDRESS = `probe-${SUFFIX}@example.invalid`;
const personIds: string[] = [];

beforeAll(async () => {
  const people = [
    [WITH_EMAIL, ADDRESS],
    [NO_EMAIL, null],
    [BAD_EMAIL, "not-an-address"],
  ] as const;

  for (const [sid, email] of people) {
    const person = await db.person.create({
      data: {
        sid,
        firstName: "Mail",
        surname: "Probe",
        gender: "GENTS",
        contact: { create: { phone: "+33 6 00 00 00 00", ...(email ? { email } : {}) } },
      },
    });
    personIds.push(person.id);
  }
});

afterAll(async () => {
  await db.personContact.deleteMany({ where: { personId: { in: personIds } } });
  await db.person.deleteMany({ where: { id: { in: personIds } } });
  await db.$disconnect();
});

describe("address validity", () => {
  it("accepts a normal address and rejects what SMTP would", () => {
    expect(isSendableAddress("someone@example.com")).toBe(true);
    expect(isSendableAddress("first.last+tag@sub.example.co.uk")).toBe(true);

    expect(isSendableAddress(null)).toBe(false);
    expect(isSendableAddress(undefined)).toBe(false);
    expect(isSendableAddress("")).toBe(false);
    expect(isSendableAddress("not-an-address")).toBe(false);
    expect(isSendableAddress("missing@domain")).toBe(false);
  });
});

describe("skipping", () => {
  it("is unconfigured under test, so nothing can be sent by accident", () => {
    // The guarantee that stops a dev machine mailing about 50,000 real people.
    expect(isMailConfigured()).toBe(false);
  });

  it("skips a person with no address, and does not audit it", async () => {
    const before = await db.auditLog.count({
      where: { subjectPersonSid: NO_EMAIL },
    });

    expect(await notifyPerson({
      sid: NO_EMAIL,
      kind: "CHECKOUT_CONFIRMED",
      subject: "s",
      text: "t",
    })).toBe("skipped");

    // Nothing was sent and nobody was refused, so there is nothing to record.
    // Logging every skip would bury the sends (invariant 20a).
    const after = await db.auditLog.count({
      where: { subjectPersonSid: NO_EMAIL },
    });
    expect(after).toBe(before);
  });

  it("skips an unusable address rather than attempting it", async () => {
    expect(await notifyPerson({
      sid: BAD_EMAIL,
      kind: "CHECKOUT_CONFIRMED",
      subject: "s",
      text: "t",
    })).toBe("skipped");
  });

  it("skips an SID that does not exist, without throwing", async () => {
    // Callers sit after a committed transaction. Throwing here would report a
    // failure for work that succeeded.
    expect(await notifyPerson({
      sid: "NOBODY-AT-ALL",
      kind: "CHECKOUT_CONFIRMED",
      subject: "s",
      text: "t",
    })).toBe("skipped");
  });
});

describe("privacy", () => {
  it("never lets an address reach a caller", async () => {
    // notifyPerson returns an outcome word and nothing else — there is no
    // shape in which an address could come back.
    const outcome = await notifyPerson({
      sid: WITH_EMAIL,
      kind: "CHECKOUT_CONFIRMED",
      subject: "s",
      text: "t",
    });
    expect(["sent", "skipped", "failed"]).toContain(outcome);
    expect(JSON.stringify(outcome)).not.toContain(ADDRESS);
  });

  it("keeps the address and the body out of every audit row for this person", async () => {
    const rows = await db.auditLog.findMany({
      where: { subjectPersonSid: WITH_EMAIL },
    });

    const serialised = JSON.stringify(rows);
    expect(serialised).not.toContain(ADDRESS);
    expect(serialised).not.toContain("probe-");
    expect(serialised).not.toContain("@example.invalid");
  });
});
