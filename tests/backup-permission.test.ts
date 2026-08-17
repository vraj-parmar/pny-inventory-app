import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Who may refresh the backup Sheet.
 *
 * The mirror no longer runs on a schedule, so this button is the only thing
 * that refreshes the fallback — which makes "who can press it" a real access
 * decision rather than a detail. Admins and owners; nobody else.
 *
 * These tests never reach Google. `runBackupNow` checks the capability BEFORE
 * doing any work, so a refusal is observable without a spreadsheet, and an
 * allowed caller fails later on configuration — which is itself the proof that
 * it got past the gate.
 */

const session = vi.hoisted(() => ({ userId: "" }));

vi.mock("@/lib/auth", () => ({
  auth: async () => ({ user: { id: session.userId } }),
  signIn: async () => undefined,
  signOut: async () => undefined,
  handlers: {},
}));

const { db } = await import("@/lib/db");
const { runBackupNow } = await import("@/lib/services/backup");

const SUFFIX = Date.now().toString(36);
const OWNER = `test-bk-owner-${SUFFIX}`;
const ADMIN = `test-bk-admin-${SUFFIX}`;
const LOGISTICS = `test-bk-log-${SUFFIX}`;
const EOD = `test-bk-eod-${SUFFIX}`;
const VOLUNTEER = `test-bk-vol-${SUFFIX}`;

const ALL = [OWNER, ADMIN, LOGISTICS, EOD, VOLUNTEER];

beforeAll(async () => {
  const users = [
    [OWNER, "OWNER"],
    [ADMIN, "ADMIN"],
    [LOGISTICS, "LOGISTICS"],
    [EOD, "EOD_CHECKER"],
    [VOLUNTEER, "VOLUNTEER"],
  ] as const;

  for (const [id, role] of users) {
    await db.user.upsert({
      where: { id },
      create: {
        id,
        email: `${id}@example.invalid`,
        role,
        genderScope: "BOTH",
        isActive: true,
      },
      update: { role, genderScope: "BOTH", isActive: true },
    });
  }
});

afterAll(async () => {
  await db.user.deleteMany({ where: { id: { in: ALL } } });
  await db.$disconnect();
});

function as(userId: string): void {
  session.userId = userId;
}

describe("who can refresh the backup Sheet", () => {
  it("refuses a volunteer", async () => {
    as(VOLUNTEER);
    await expect(runBackupNow()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("refuses logistics and EoD checkers", async () => {
    as(LOGISTICS);
    await expect(runBackupNow()).rejects.toMatchObject({ code: "FORBIDDEN" });

    as(EOD);
    await expect(runBackupNow()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("lets an admin through the gate", async () => {
    as(ADMIN);
    // Past the capability check, so it fails on configuration instead — which
    // is precisely the distinction being asserted.
    await expect(runBackupNow()).rejects.not.toMatchObject({ code: "FORBIDDEN" });
  });

  it("lets the owner through the gate", async () => {
    as(OWNER);
    await expect(runBackupNow()).rejects.not.toMatchObject({ code: "FORBIDDEN" });
  });

  it("records a refusal, because a pattern of them is worth seeing", async () => {
    as(VOLUNTEER);
    const before = await db.auditLog.count({
      where: { action: "ACCESS_DENIED", actorUserId: VOLUNTEER },
    });

    await expect(runBackupNow()).rejects.toThrow();

    const after = await db.auditLog.count({
      where: { action: "ACCESS_DENIED", actorUserId: VOLUNTEER },
    });
    expect(after).toBe(before + 1);
  });
});
