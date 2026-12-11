import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The development-only sign-in, exercised through the REAL service.
 *
 * The headline guarantee is the first describe block: with NODE_ENV set to
 * "production", nothing turns this on, not even the explicit flag. Every
 * refusal is also checked for its side effect: no Session row may exist
 * afterwards, because a refused sign-in that still minted a session would be
 * a working back door with a polite error message on top.
 */

const { db } = await import("@/lib/db");
const { isDevSignInEnabled } = await import("@/lib/dev-sign-in");
const { createDevSession, listDevUsers } = await import("@/lib/services/dev-sign-in");

const SUFFIX = Date.now().toString(36);
const DEMO = `devtest-${SUFFIX}@example.test`;
const INACTIVE_DEMO = `devtest-inactive-${SUFFIX}@example.test`;
const NOT_DEMO = `devtest-${SUFFIX}@example.invalid`;
const ALL = [DEMO, INACTIVE_DEMO, NOT_DEMO];

const DEV_ON = { NODE_ENV: "development", DEV_SIGN_IN: "true" } as const;

async function sessionsFor(email: string): Promise<number> {
  return db.session.count({ where: { user: { email } } });
}

beforeAll(async () => {
  await db.user.createMany({
    data: [
      { email: DEMO, name: "Dev Test", role: "VOLUNTEER", genderScope: "BOTH", isActive: true },
      { email: INACTIVE_DEMO, role: "VOLUNTEER", genderScope: "BOTH", isActive: false },
      { email: NOT_DEMO, role: "OWNER", genderScope: "BOTH", isActive: true },
    ],
  });
});

afterAll(async () => {
  // Sessions cascade with their user. Audit rows stay: the log is append-only.
  await db.user.deleteMany({ where: { email: { in: ALL } } });
});

describe("the switch", () => {
  it.each([
    [{ NODE_ENV: "production", DEV_SIGN_IN: "true" }, false],
    [{ NODE_ENV: "production" }, false],
    [{ NODE_ENV: "test", DEV_SIGN_IN: "true" }, false],
    [{ NODE_ENV: "development" }, false],
    [{ NODE_ENV: "development", DEV_SIGN_IN: "1" }, false],
    [{ NODE_ENV: "development", DEV_SIGN_IN: "TRUE" }, false],
    [{ DEV_SIGN_IN: "true" }, false],
    [{ NODE_ENV: "development", DEV_SIGN_IN: "true" }, true],
  ])("%o → %s", (env, expected) => {
    expect(isDevSignInEnabled(env)).toBe(expected);
  });

  it("is off under the test runner's own environment", () => {
    expect(isDevSignInEnabled()).toBe(false);
  });
});

describe("in a production build", () => {
  const PRODUCTION_WITH_FLAG = { NODE_ENV: "production", DEV_SIGN_IN: "true" };

  it("refuses to create a session, even with the flag set", async () => {
    const result = await createDevSession({ email: DEMO }, PRODUCTION_WITH_FLAG);

    expect(result.ok).toBe(false);
    expect(await sessionsFor(DEMO)).toBe(0);
  });

  it("offers no accounts to pick from", async () => {
    expect(await listDevUsers(PRODUCTION_WITH_FLAG)).toEqual([]);
  });
});

describe("in development", () => {
  it("refuses without the explicit flag", async () => {
    const result = await createDevSession({ email: DEMO }, { NODE_ENV: "development" });

    expect(result.ok).toBe(false);
    expect(await sessionsFor(DEMO)).toBe(0);
  });

  it("refuses a real-looking account, even an active owner", async () => {
    const result = await createDevSession({ email: NOT_DEMO }, DEV_ON);

    expect(result.ok).toBe(false);
    expect(await sessionsFor(NOT_DEMO)).toBe(0);
  });

  it("refuses a deactivated demo account", async () => {
    const result = await createDevSession({ email: INACTIVE_DEMO }, DEV_ON);

    expect(result.ok).toBe(false);
    expect(await sessionsFor(INACTIVE_DEMO)).toBe(0);
  });

  it("gives one answer for every refusal, so it leaks nothing", async () => {
    const answers = await Promise.all([
      createDevSession({ email: DEMO }, { NODE_ENV: "production" }),
      createDevSession({ email: NOT_DEMO }, DEV_ON),
      createDevSession({ email: INACTIVE_DEMO }, DEV_ON),
      createDevSession({ email: `nobody-${SUFFIX}@example.test` }, DEV_ON),
      createDevSession({ email: 42 }, DEV_ON),
    ]);

    expect(new Set(answers.map((a) => JSON.stringify(a))).size).toBe(1);
  });

  it("lists only active demo accounts", async () => {
    const emails = (await listDevUsers(DEV_ON)).map((u) => u.email);

    expect(emails).toContain(DEMO);
    expect(emails).not.toContain(INACTIVE_DEMO);
    expect(emails).not.toContain(NOT_DEMO);
  });

  it("creates one database session and audits it in the same transaction", async () => {
    const user = await db.user.findUniqueOrThrow({ where: { email: DEMO } });
    const auditBefore = await db.auditLog.count({
      where: { action: "AUTH_SIGN_IN", entityId: user.id },
    });

    const result = await createDevSession({ email: ` ${DEMO.toUpperCase()} ` }, DEV_ON);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const session = await db.session.findUniqueOrThrow({
      where: { sessionToken: result.data.sessionToken },
    });
    expect(session.userId).toBe(user.id);
    expect(result.data.sessionToken).toMatch(/^[0-9a-f]{64}$/);

    const days = (session.expires.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThanOrEqual(30);

    const auditAfter = await db.auditLog.count({
      where: { action: "AUTH_SIGN_IN", entityId: user.id, actorUserId: user.id },
    });
    expect(auditAfter).toBe(auditBefore + 1);
  });
});
