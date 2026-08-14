import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Reconciliation (docs/04-quantity-semantics.md).
 *
 * A reconciliation job that has never caught anything is indistinguishable from
 * one that cannot. So these tests CORRUPT the database deliberately — writing
 * counters that no legitimate code path would produce — and assert the report
 * notices. Then they assert it changed nothing, because reporting without
 * repairing is the whole point.
 */

const session = vi.hoisted(() => ({ userId: "" }));

vi.mock("@/lib/auth", () => ({
  auth: async () => ({ user: { id: session.userId } }),
  signIn: async () => undefined,
  signOut: async () => undefined,
  handlers: {},
}));

const { db } = await import("@/lib/db");
const { runReconciliation, countCriticalMismatches } = await import(
  "@/lib/services/reconciliation"
);
type Mismatch = Awaited<
  ReturnType<typeof runReconciliation>
>["mismatches"][number];
const { confirmCheckout } = await import("@/lib/services/checkout");

const SUFFIX = Date.now().toString(36);
const ADMIN = `test-rec-admin-${SUFFIX}`;
const VOLUNTEER = `test-rec-vol-${SUFFIX}`;

const ids = { person: "", item: "", line: "", transaction: "" };

beforeAll(async () => {
  await db.user.upsert({
    where: { id: ADMIN },
    create: {
      id: ADMIN,
      email: `${ADMIN}@example.invalid`,
      role: "ADMIN",
      genderScope: "BOTH",
      isActive: true,
    },
    update: { role: "ADMIN", genderScope: "BOTH", isActive: true },
  });
  await db.user.upsert({
    where: { id: VOLUNTEER },
    create: {
      id: VOLUNTEER,
      email: `${VOLUNTEER}@example.invalid`,
      role: "VOLUNTEER",
      genderScope: "BOTH",
      isActive: true,
    },
    update: { role: "VOLUNTEER", genderScope: "BOTH", isActive: true },
  });

  const person = await db.person.create({
    data: { sid: `T-REC-${SUFFIX}`, firstName: "Recon", surname: "Probe", gender: "GENTS" },
  });
  ids.person = person.id;

  const max = await db.item.aggregate({ where: { type: "PROP" }, _max: { seq: true } });
  const base = (max._max.seq ?? 0) + 7000;
  const item = await db.item.create({
    data: {
      code: `P-${base}`,
      type: "PROP",
      seq: base,
      name: "Reconciliation probe",
      totalQty: 10,
      origin: "LONDON",
    },
  });
  ids.item = item.id;

  session.userId = ADMIN;
  const result = await confirmCheckout({
    requestId: randomUUID(),
    personId: ids.person,
    lines: [{ itemId: ids.item, qty: 3, expectedReturnDate: "2026-09-30" }],
  });
  ids.transaction = result.transactionId;

  const line = await db.checkoutLine.findFirst({
    where: { transactionId: result.transactionId },
    select: { id: true },
  });
  ids.line = line?.id ?? "";
});

afterAll(async () => {
  await db.checkoutLine.deleteMany({ where: { transactionId: ids.transaction } });
  await db.checkoutTransaction.deleteMany({ where: { id: ids.transaction } });
  await db.item.deleteMany({ where: { id: ids.item } });
  await db.person.deleteMany({ where: { id: ids.person } });
  await db.user.deleteMany({ where: { id: { in: [ADMIN, VOLUNTEER] } } });
  await db.$disconnect();
});

function as(userId: string): void {
  session.userId = userId;
}

/** Only our probe's mismatches — the shared test branch holds other data. */
function forProbe(mismatches: Mismatch[], needle: string): Mismatch[] {
  return mismatches.filter((m) => m.entity.includes(needle));
}

describe("permissions", () => {
  it("is refused to a volunteer", async () => {
    as(VOLUNTEER);
    await expect(runReconciliation()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("R1 — verified counter against the ledger", () => {
  it("catches a counter that no allocation supports", async () => {
    as(ADMIN);

    // Nothing has been returned, so any non-zero verified count is a lie.
    await db.checkoutLine.update({
      where: { id: ids.line },
      data: { verifiedReturnedQty: 2 },
    });

    const report = await runReconciliation();
    const ours = forProbe(report.mismatches, ids.line);

    const r1 = ours.find((m) => m.check === "R1");
    expect(r1).toBeDefined();
    expect(r1?.expected).toBe(0);
    expect(r1?.actual).toBe(2);
    expect(report.failed).toContain("R1");
  });

  it("REPORTS ONLY — the corrupt value is still there afterwards", async () => {
    as(ADMIN);
    await runReconciliation();

    const line = await db.checkoutLine.findUnique({
      where: { id: ids.line },
      select: { verifiedReturnedQty: true },
    });

    // A mismatch is evidence. Silently patching it destroys the trace of the
    // bug that caused it and leaves the cause in place.
    expect(line?.verifiedReturnedQty).toBe(2);
  });

  it("passes again once the value is put right", async () => {
    as(ADMIN);
    await db.checkoutLine.update({
      where: { id: ids.line },
      data: { verifiedReturnedQty: 0 },
    });

    const report = await runReconciliation();
    expect(forProbe(report.mismatches, ids.line)).toHaveLength(0);
  });
});

describe("R3 — no line repaid more than it lent", () => {
  it("catches an over-repaid line", async () => {
    as(ADMIN);

    // 3 were taken; claiming 4 back is impossible.
    await db.checkoutLine.update({
      where: { id: ids.line },
      data: { verifiedReturnedQty: 4 },
    });

    const report = await runReconciliation();
    const ours = forProbe(report.mismatches, ids.line);

    expect(ours.some((m) => m.check === "R3")).toBe(true);

    await db.checkoutLine.update({
      where: { id: ids.line },
      data: { verifiedReturnedQty: 0 },
    });
  });
});

describe("R5 — negative availability", () => {
  it("catches stock lent that does not exist", async () => {
    as(ADMIN);

    // 3 are out; dropping the total to 1 makes availability negative.
    await db.item.update({ where: { id: ids.item }, data: { totalQty: 1 } });

    const report = await runReconciliation();
    const ours = forProbe(report.mismatches, "Reconciliation probe").concat(
      report.mismatches.filter((m) => m.entity.includes("P-")),
    );

    const r5 = ours.find((m) => m.check === "R5" && m.actual !== null && m.actual < 0);
    expect(r5).toBeDefined();

    // The cheap dashboard version must see it too, without anyone running a job.
    expect(await countCriticalMismatches()).toBeGreaterThan(0);

    await db.item.update({ where: { id: ids.item }, data: { totalQty: 10 } });
  });
});

describe("the report", () => {
  it("names every check that passed, so a clean run is explicit", async () => {
    as(ADMIN);
    const report = await runReconciliation();

    expect([...report.passed, ...report.failed].sort()).toEqual([
      "R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8",
    ]);
    expect(report.passed).not.toHaveLength(0);
  });

  it("audits the run, and separately audits a mismatch", async () => {
    as(ADMIN);

    await db.checkoutLine.update({
      where: { id: ids.line },
      data: { verifiedReturnedQty: 2 },
    });
    await runReconciliation();

    const run = await db.auditLog.findFirst({
      where: { action: "RECONCILIATION_RUN" },
      orderBy: { id: "desc" },
    });
    const mismatch = await db.auditLog.findFirst({
      where: { action: "RECONCILIATION_MISMATCH" },
      orderBy: { id: "desc" },
    });

    expect(run?.actorUserId).toBe(ADMIN);
    // A separate action so "when did this first appear?" is answerable from the
    // log rather than from memory.
    expect(mismatch?.outcome).toBe("FAILURE");

    await db.checkoutLine.update({
      where: { id: ids.line },
      data: { verifiedReturnedQty: 0 },
    });
  });
});
