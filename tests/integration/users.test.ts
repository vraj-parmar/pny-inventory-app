import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Volunteer administration, exercised through the REAL service.
 *
 * Every test here is a privilege-escalation attempt. The UI hides these
 * controls, but hiding is not enforcement (docs/spec/12-access-control.md) — so each
 * one calls the service directly, exactly as a crafted request would.
 *
 * `session.userId` is swapped between cases so the same service sees a
 * different actor, which is the only way to test "an admin cannot do what an
 * owner can" honestly.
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
const { createUser, listUsers, setActive, setAuditor, updateAccess } = await import(
  "@/lib/services/users"
);

const SUFFIX = Date.now().toString(36);

const OWNER = `test-owner-${SUFFIX}`;
const ADMIN = `test-admin-${SUFFIX}`;
const SCOPED_ADMIN = `test-scoped-admin-${SUFFIX}`;
const VOLUNTEER = `test-volunteer-${SUFFIX}`;

/** Emails created BY the tests, so cleanup can find them. */
const created: string[] = [];

function email(name: string): string {
  return `${name}@example.invalid`;
}

async function seed(
  id: string,
  role: "OWNER" | "ADMIN" | "LOGISTICS" | "EOD_CHECKER" | "VOLUNTEER",
  genderScope: "GENTS" | "LADIES" | "BOTH",
): Promise<void> {
  await db.user.upsert({
    where: { id },
    create: { id, email: email(id), role, genderScope, isActive: true },
    update: { role, genderScope, isActive: true },
  });
}

beforeAll(async () => {
  await seed(OWNER, "OWNER", "BOTH");
  await seed(ADMIN, "ADMIN", "BOTH");
  await seed(SCOPED_ADMIN, "ADMIN", "GENTS");
  await seed(VOLUNTEER, "VOLUNTEER", "BOTH");
});

afterAll(async () => {
  const ids = [OWNER, ADMIN, SCOPED_ADMIN, VOLUNTEER];
  await db.session.deleteMany({ where: { userId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.user.deleteMany({ where: { email: { in: created } } });
  await db.$disconnect();
});

/** Runs a block as a given user. */
function as(userId: string): void {
  session.userId = userId;
}

/** Registers an email so afterAll removes it whether or not creation worked. */
function newEmail(label: string): string {
  const address = `new-${label}-${SUFFIX}-${randomUUID().slice(0, 8)}@example.invalid`;
  created.push(address);
  return address;
}

describe("createUser", () => {
  it("lets an owner add a volunteer", async () => {
    as(OWNER);
    const address = newEmail("vol");

    await createUser({ email: address, role: "VOLUNTEER", genderScope: "LADIES" });

    const user = await db.user.findUnique({ where: { email: address } });
    expect(user?.role).toBe("VOLUNTEER");
    expect(user?.genderScope).toBe("LADIES");
    expect(user?.isActive).toBe(true);
    // Never granted at creation, whoever is asking (FR-94).
    expect(user?.isAuditor).toBe(false);
  });

  it("refuses to let an admin mint a peer or a superior", async () => {
    as(ADMIN);

    await expect(
      createUser({ email: newEmail("peer"), role: "ADMIN", genderScope: "BOTH" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      createUser({ email: newEmail("boss"), role: "OWNER", genderScope: "BOTH" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("refuses to let a scoped admin grant access wider than their own", async () => {
    as(SCOPED_ADMIN);

    // A GENTS admin creating a BOTH volunteer would be an escalation laundered
    // through a second account.
    await expect(
      createUser({ email: newEmail("wide"), role: "VOLUNTEER", genderScope: "BOTH" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    await expect(
      createUser({ email: newEmail("other"), role: "VOLUNTEER", genderScope: "LADIES" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("now allows a gender-scoped logistics user, since transit is gone", async () => {
    as(OWNER);

    /**
     * The inverse of a rule this codebase used to enforce. Logistics required
     * BOTH only because transit was ungendered; with transit removed the role
     * grants exactly what a volunteer does, and forcing BOTH would hand out
     * WIDER access than anybody asked for.
     */
    const address = newEmail("scoped-log");
    await createUser({ email: address, role: "LOGISTICS", genderScope: "GENTS" });

    const row = await db.user.findUniqueOrThrow({ where: { email: address } });
    expect(row.role).toBe("LOGISTICS");
    expect(row.genderScope).toBe("GENTS");
  });

  it("refuses a duplicate email rather than silently reusing the account", async () => {
    as(OWNER);
    const address = newEmail("dupe");

    await createUser({ email: address, role: "VOLUNTEER", genderScope: "BOTH" });

    await expect(
      createUser({ email: address, role: "ADMIN", genderScope: "BOTH" }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("normalises the email, so case cannot create a second account", async () => {
    as(OWNER);
    const address = newEmail("case");

    await createUser({ email: address.toUpperCase(), role: "VOLUNTEER", genderScope: "BOTH" });

    // Google hands back a lowercase address; a capitalised duplicate here would
    // be an account nobody can ever sign in to.
    expect(await db.user.findUnique({ where: { email: address } })).not.toBeNull();
  });

  it("is refused outright for a volunteer", async () => {
    as(VOLUNTEER);

    await expect(
      createUser({ email: newEmail("sneaky"), role: "VOLUNTEER", genderScope: "BOTH" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("updateAccess", () => {
  it("refuses to let anyone edit their own access, including the owner", async () => {
    as(OWNER);

    await expect(
      updateAccess({ userId: OWNER, role: "OWNER", genderScope: "BOTH" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("refuses to let an admin demote or promote an existing admin", async () => {
    as(ADMIN);

    // Even though VOLUNTEER is otherwise assignable by an admin, the TARGET
    // being an admin makes this an owner-only act — otherwise two admins can
    // demote each other.
    await expect(
      updateAccess({ userId: SCOPED_ADMIN, role: "VOLUNTEER", genderScope: "GENTS" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("lets an owner change a role, and audits the before and after", async () => {
    as(OWNER);

    await updateAccess({ userId: VOLUNTEER, role: "EOD_CHECKER", genderScope: "BOTH" });

    const user = await db.user.findUnique({ where: { id: VOLUNTEER } });
    expect(user?.role).toBe("EOD_CHECKER");

    const entry = await db.auditLog.findFirst({
      where: { entityId: VOLUNTEER, action: "USER_ROLE_CHANGED" },
      orderBy: { at: "desc" },
    });
    expect(entry?.actorUserId).toBe(OWNER);
    expect(entry?.data).toMatchObject({ from: "VOLUNTEER", to: "EOD_CHECKER" });

    // Put it back, so later tests see the role they expect.
    await updateAccess({ userId: VOLUNTEER, role: "VOLUNTEER", genderScope: "BOTH" });
  });
});

describe("setAuditor", () => {
  it("is refused to an admin — only the owner grants audit access", async () => {
    as(ADMIN);

    await expect(setAuditor(VOLUNTEER, true)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("is refused on yourself, so an owner cannot quietly self-appoint", async () => {
    as(OWNER);

    await expect(setAuditor(OWNER, true)).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("lets the owner grant and revoke, auditing both", async () => {
    as(OWNER);

    await setAuditor(VOLUNTEER, true);
    expect((await db.user.findUnique({ where: { id: VOLUNTEER } }))?.isAuditor).toBe(true);

    await setAuditor(VOLUNTEER, false);
    expect((await db.user.findUnique({ where: { id: VOLUNTEER } }))?.isAuditor).toBe(false);

    const actions = await db.auditLog.findMany({
      where: { entityId: VOLUNTEER, action: { in: ["AUDITOR_GRANTED", "AUDITOR_REVOKED"] } },
      select: { action: true },
    });
    expect(actions.map((entry) => entry.action)).toEqual(
      expect.arrayContaining(["AUDITOR_GRANTED", "AUDITOR_REVOKED"]),
    );
  });
});

describe("setActive", () => {
  it("ends every open session, so access stops on the next request", async () => {
    as(OWNER);

    await db.session.create({
      data: {
        id: randomUUID(),
        sessionToken: randomUUID(),
        userId: VOLUNTEER,
        expires: new Date(Date.now() + 3_600_000),
      },
    });

    await setActive(VOLUNTEER, false);

    // Database-backed sessions are the whole reason this works: a JWT would
    // stay valid until it expired.
    expect(await db.session.count({ where: { userId: VOLUNTEER } })).toBe(0);
    expect((await db.user.findUnique({ where: { id: VOLUNTEER } }))?.isActive).toBe(false);

    await setActive(VOLUNTEER, true);
  });

  it("refuses to let anyone deactivate themselves", async () => {
    as(OWNER);

    await expect(setActive(OWNER, false)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("refuses to let an admin deactivate an owner", async () => {
    as(ADMIN);

    await expect(setActive(OWNER, false)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("listUsers", () => {
  it("marks the signed-in user, so the UI can explain the locked controls", async () => {
    as(ADMIN);

    const users = await listUsers();
    const self = users.find((user) => user.id === ADMIN);

    expect(self?.isSelf).toBe(true);
    expect(users.filter((user) => user.isSelf)).toHaveLength(1);
  });

  it("is refused to a volunteer", async () => {
    as(VOLUNTEER);

    await expect(listUsers()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
