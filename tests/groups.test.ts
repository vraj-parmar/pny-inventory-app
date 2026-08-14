import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * PNY groups, through the REAL service (docs/10-flow-pny-groups.md).
 *
 * The load-bearing test in this file is "a plan reserves nothing". Everything
 * else about the group flow follows from it: availability stays honest, plans
 * stay editable, and over-allocation is a warning rather than a block.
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
  createGroup,
  getGroup,
  getFeasibility,
  findGroupForLead,
  listGroups,
  setAllocation,
  setGroupPacked,
  setLead,
  setPacked,
} = await import("@/lib/services/groups");
const { confirmCheckout } = await import("@/lib/services/checkout");
const { availableForUpdate } = await import("@/lib/quantities");

const SUFFIX = Date.now().toString(36);
const ADMIN = `test-grp-admin-${SUFFIX}`;
const LADIES_ADMIN = `test-grp-ladies-${SUFFIX}`;

const ids = {
  lead: "",
  otherLead: "",
  ladyLead: "",
  item: "",
  scarce: "",
  group: "",
  ladiesGroup: "",
};
const transactions: string[] = [];

beforeAll(async () => {
  for (const [id, genderScope] of [
    [ADMIN, "BOTH"],
    [LADIES_ADMIN, "LADIES"],
  ] as const) {
    await db.user.upsert({
      where: { id },
      create: { id, email: `${id}@example.invalid`, role: "ADMIN", genderScope, isActive: true },
      update: { role: "ADMIN", genderScope, isActive: true },
    });
  }

  const lead = await db.person.create({
    data: { sid: `T-GL-${SUFFIX}`, firstName: "Group", surname: "Lead", gender: "GENTS" },
  });
  const other = await db.person.create({
    data: { sid: `T-GO-${SUFFIX}`, firstName: "Other", surname: "Lead", gender: "GENTS" },
  });
  const lady = await db.person.create({
    data: { sid: `T-GLA-${SUFFIX}`, firstName: "Lady", surname: "Lead", gender: "LADIES" },
  });
  ids.lead = lead.id;
  ids.otherLead = other.id;
  ids.ladyLead = lady.id;

  const max = await db.item.aggregate({ where: { type: "PROP" }, _max: { seq: true } });
  const base = (max._max.seq ?? 0) + 5000;

  const item = await db.item.create({
    data: {
      code: `P-${base}`, type: "PROP", seq: base, name: "Group probe",
      totalQty: 20, origin: "LONDON", rack: 2, rowLetter: "B", box: 3,
    },
  });
  const scarce = await db.item.create({
    data: {
      code: `P-${base + 1}`, type: "PROP", seq: base + 1, name: "Scarce group probe",
      totalQty: 3, origin: "LONDON", rack: 1, rowLetter: "A", box: 1,
    },
  });
  ids.item = item.id;
  ids.scarce = scarce.id;
});

afterAll(async () => {
  await db.checkoutLine.deleteMany({ where: { transactionId: { in: transactions } } });
  await db.checkoutTransaction.deleteMany({ where: { id: { in: transactions } } });
  await db.groupAllocation.deleteMany({
    where: { groupId: { in: [ids.group, ids.ladiesGroup].filter(Boolean) } },
  });
  await db.group.deleteMany({
    where: { id: { in: [ids.group, ids.ladiesGroup].filter(Boolean) } },
  });
  await db.item.deleteMany({ where: { id: { in: [ids.item, ids.scarce] } } });
  await db.person.deleteMany({
    where: { id: { in: [ids.lead, ids.otherLead, ids.ladyLead] } },
  });
  await db.user.deleteMany({ where: { id: { in: [ADMIN, LADIES_ADMIN] } } });
  await db.$disconnect();
});

function as(userId: string): void {
  session.userId = userId;
}

describe("createGroup", () => {
  it("creates a group and audits it", async () => {
    as(ADMIN);

    const group = await createGroup({
      name: `Probe group ${SUFFIX}`,
      leadSid: `T-GL-${SUFFIX}`,
      gender: "GENTS",
    });
    ids.group = group.id;

    const entry = await db.auditLog.findFirst({
      where: { entityId: group.id, action: "GROUP_CREATED" },
    });
    expect(entry?.subjectPersonSid).toBe(`T-GL-${SUFFIX}`);
  });

  it("refuses a lead who is not in the directory", async () => {
    as(ADMIN);

    // The directory is authoritative — no override, no "add them anyway".
    await expect(
      createGroup({ name: `Ghost ${SUFFIX}`, leadSid: "NOT-A-REAL-SID", gender: "GENTS" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("refuses a lead whose gender does not match the group", async () => {
    as(ADMIN);

    await expect(
      createGroup({ name: `Mismatch ${SUFFIX}`, leadSid: `T-GLA-${SUFFIX}`, gender: "GENTS" }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("refuses a duplicate name", async () => {
    as(ADMIN);

    await expect(
      createGroup({ name: `Probe group ${SUFFIX}`, leadSid: `T-GO-${SUFFIX}`, gender: "GENTS" }),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("refuses a group outside the caller's scope", async () => {
    as(LADIES_ADMIN);

    await expect(
      createGroup({ name: `Scoped ${SUFFIX}`, leadSid: `T-GO-${SUFFIX}`, gender: "GENTS" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("a plan reserves nothing", () => {
  it("does not move availability when items are allocated", async () => {
    as(ADMIN);

    const before = await db.$transaction((tx) => availableForUpdate(tx, ids.item));

    await setAllocation({ groupId: ids.group, itemId: ids.item, plannedQty: 6 });

    const after = await db.$transaction((tx) => availableForUpdate(tx, ids.item));

    // THE invariant. A returned-but-unverified unit is not back in stock, and a
    // PLANNED unit was never out of it.
    expect(after).toBe(before);
  });

  it("allows planning far beyond stock — a warning, never a block", async () => {
    as(ADMIN);

    // 99 against a totalQty of 3. Groups are planned by different people over
    // weeks; refusing here just moves the problem into a spreadsheet.
    await setAllocation({ groupId: ids.group, itemId: ids.scarce, plannedQty: 99 });

    const detail = await getGroup(ids.group);
    const line = detail.allocations.find((a) => a.itemId === ids.scarce);

    expect(line?.plannedQty).toBe(99);
    expect(line?.overAllocated).toBe(true);
  });

  it("reports over-allocation as a feasibility shortfall", async () => {
    as(ADMIN);

    const rows = await getFeasibility();
    const row = rows.find((r) => r.itemId === ids.scarce);

    expect(row).toBeDefined();
    expect(row?.plannedUnits).toBe(99);
    expect(row?.totalQty).toBe(3);
    expect(row?.shortfall).toBe(96);
  });
});

describe("setAllocation", () => {
  it("updates an existing line rather than duplicating it", async () => {
    as(ADMIN);

    await setAllocation({ groupId: ids.group, itemId: ids.item, plannedQty: 4 });
    const detail = await getGroup(ids.group);

    expect(detail.allocations.filter((a) => a.itemId === ids.item)).toHaveLength(1);
    expect(detail.allocations.find((a) => a.itemId === ids.item)?.plannedQty).toBe(4);
  });

  it("removes the line at zero", async () => {
    as(ADMIN);

    await setAllocation({ groupId: ids.group, itemId: ids.scarce, plannedQty: 0 });
    const detail = await getGroup(ids.group);

    expect(detail.allocations.find((a) => a.itemId === ids.scarce)).toBeUndefined();

    // Put it back for the ordering test below.
    await setAllocation({ groupId: ids.group, itemId: ids.scarce, plannedQty: 2 });
  });

  it("sorts the list in walking order, rack then row then box", async () => {
    as(ADMIN);

    const detail = await getGroup(ids.group);
    const codes = detail.allocations.map((a) => a.code);

    // Scarce sits at rack 1 and the other at rack 2, so it comes first.
    expect(codes[0]).toContain("P-");
    expect(detail.allocations[0]?.rack).toBe(1);
    expect(detail.allocations[1]?.rack).toBe(2);
  });
});

describe("packing", () => {
  it("records a packed count and who packed it", async () => {
    as(ADMIN);

    await setPacked({ groupId: ids.group, itemId: ids.item, packedQty: 4 });

    const allocation = await db.groupAllocation.findFirst({
      where: { groupId: ids.group, itemId: ids.item },
      select: { packedQty: true, packedByUserId: true, packedAt: true },
    });
    expect(allocation?.packedQty).toBe(4);
    expect(allocation?.packedByUserId).toBe(ADMIN);
    expect(allocation?.packedAt).not.toBeNull();
  });

  it("allows marking packed while short, but records the shortfall", async () => {
    as(ADMIN);

    // Scarce is planned 2 and packed 0 — short, but a real situation.
    await setGroupPacked(ids.group, true);

    const entry = await db.auditLog.findFirst({
      where: { entityId: ids.group, action: "GROUP_PACKED" },
      orderBy: { at: "desc" },
    });
    expect(entry?.summary).toContain("not matching plan");

    await setGroupPacked(ids.group, false);
  });
});

describe("findGroupForLead", () => {
  it("finds the group from the lead's SID, so there is no PNY mode to remember", async () => {
    as(ADMIN);

    const group = await findGroupForLead(`T-GL-${SUFFIX}`);

    expect(group?.id).toBe(ids.group);
    expect(group?.allocations.length).toBeGreaterThan(0);
  });

  it("returns null for someone who leads nothing", async () => {
    as(ADMIN);

    expect(await findGroupForLead(`T-GO-${SUFFIX}`)).toBeNull();
  });

  it("returns null out of scope, rather than revealing the group", async () => {
    as(LADIES_ADMIN);

    expect(await findGroupForLead(`T-GL-${SUFFIX}`)).toBeNull();
  });
});

describe("setLead", () => {
  it("changes freely while the group has collected nothing", async () => {
    as(ADMIN);

    await setLead({ groupId: ids.group, leadSid: `T-GO-${SUFFIX}` });
    expect((await getGroup(ids.group)).leadSid).toBe(`T-GO-${SUFFIX}`);

    await setLead({ groupId: ids.group, leadSid: `T-GL-${SUFFIX}` });
    expect((await getGroup(ids.group)).leadSid).toBe(`T-GL-${SUFFIX}`);
  });

  it("refuses once the group has items out, naming the way forward", async () => {
    as(ADMIN);

    const result = await confirmCheckout({
      requestId: randomUUID(),
      personId: ids.lead,
      groupId: ids.group,
      lines: [{ itemId: ids.item, qty: 2, expectedReturnDate: "2026-09-30" }],
    });
    transactions.push(result.transactionId);

    // Reassigning now would rewrite live check-out lines and move someone's
    // overdue obligations onto a person who never stood at the desk.
    await expect(
      setLead({ groupId: ids.group, leadSid: `T-GO-${SUFFIX}` }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });

    // The refusal must say what to do instead, not just "no".
    await expect(
      setLead({ groupId: ids.group, leadSid: `T-GO-${SUFFIX}` }),
    ).rejects.toThrow(/Return the items/);
  });

  it("shows the group as having collected", async () => {
    as(ADMIN);

    const detail = await getGroup(ids.group);
    expect(detail.hasCollected).toBe(true);
    expect(detail.openTransactionIds.length).toBeGreaterThan(0);

    const summary = (await listGroups()).find((g) => g.id === ids.group);
    expect(summary?.hasCollected).toBe(true);
  });

  it("surfaces what the group already has out, so a second collection cannot double it", async () => {
    as(ADMIN);

    const group = await findGroupForLead(`T-GL-${SUFFIX}`);
    const line = group?.allocations.find((a) => a.itemId === ids.item);

    expect(line?.alreadyOut).toBe(2);
  });
});

describe("scope", () => {
  it("hides another gender's groups from the list entirely", async () => {
    as(LADIES_ADMIN);

    const groups = await listGroups();
    expect(groups.find((g) => g.id === ids.group)).toBeUndefined();
  });

  it("answers not-found for a group outside scope", async () => {
    as(LADIES_ADMIN);

    await expect(getGroup(ids.group)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("refuses to allocate into a group outside scope", async () => {
    as(LADIES_ADMIN);

    await expect(
      setAllocation({ groupId: ids.group, itemId: ids.item, plannedQty: 1 }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("responsibility (FR-75, FR-76)", () => {
  it("attaches every line to the LEAD, so no group-specific logic is needed later", async () => {
    as(ADMIN);

    const lines = await db.checkoutLine.findMany({
      where: { transactionId: { in: transactions } },
      select: { personId: true, transaction: { select: { groupId: true } } },
    });

    expect(lines.length).toBeGreaterThan(0);
    // The loan is one person's loan. That is what makes the overdue list, the
    // check-in screen and on-behalf returns work with no group awareness.
    expect(lines.every((line) => line.personId === ids.lead)).toBe(true);
    expect(lines.every((line) => line.transaction.groupId === ids.group)).toBe(true);
  });

  it("shows the group's items under the lead's own SID at check-in", async () => {
    as(ADMIN);

    const { getOutstanding } = await import("@/lib/services/checkin");
    const outstanding = await getOutstanding(ids.lead);

    const line = outstanding.find((l) => l.itemId === ids.item);
    expect(line?.stillOwed).toBe(2);
  });
});
