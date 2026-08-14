import { z } from "zod";

import type { Gender, Prisma } from "@/generated/prisma/client";
import { visibleGenders } from "@/lib/capabilities";
import { db } from "@/lib/db";
import { ServiceError, notFoundOrOutOfScope } from "@/lib/errors";
import { requireCapability, requireSubjectInScope } from "@/lib/service";
import type { Actor } from "@/lib/service";
import { auditedTransaction } from "@/lib/tx";

/**
 * PNY groups (docs/10-flow-pny-groups.md).
 *
 * THE ONE THING TO HOLD ON TO: a group allocation is a PLAN, NOT A LOAN. It
 * reserves nothing and moves no stock. Nothing in this file takes a row lock or
 * consults availability, and that is deliberate — availability stays honest
 * right up to the moment items leave the shelf, and a plan stays freely
 * editable until then.
 *
 * The corollary is that over-allocation is a WARNING, NEVER A BLOCK. A hundred
 * groups are planned by different people over weeks; refusing to save because
 * another group wants the same costume just moves the problem into a
 * spreadsheet where nobody can see it.
 */

/** Groups are gendered, so scope applies to the group, not to its lead. */
function scopeFilter(actor: Actor): Prisma.GroupWhereInput {
  return { gender: { in: visibleGenders(actor.genderScope) } };
}

export interface GroupSummary {
  id: string;
  name: string;
  gender: Gender;
  leadSid: string;
  leadName: string;
  itemCount: number;
  plannedUnits: number;
  isPacked: boolean;
  /** True once the group has collected anything that is not fully returned. */
  hasCollected: boolean;
}

export interface GroupAllocationRow {
  id: string;
  itemId: string;
  code: string;
  name: string;
  plannedQty: number;
  packedQty: number | null;
  rack: number | null;
  rowLetter: string | null;
  box: number | null;
  /** Total planned for this item across EVERY group, not just this one. */
  plannedEverywhere: number;
  totalQty: number;
  /** Demand across all groups exceeds stock. A warning, never a block. */
  overAllocated: boolean;
}

export interface GroupDetail extends GroupSummary {
  notes: string | null;
  allocations: GroupAllocationRow[];
  /** Open collections, which is what freezes the lead. */
  openTransactionIds: string[];
}

/**
 * Does this group have items out?
 *
 * Uses the same definition as everywhere else — units checked out minus
 * verified and pending returns — rather than transaction status alone, because
 * a fully returned COMPLETED transaction should not freeze the lead forever.
 */
async function openTransactionsFor(
  tx: Prisma.TransactionClient | typeof db,
  groupId: string,
): Promise<string[]> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT DISTINCT ct.id AS id
    FROM "CheckoutTransaction" ct
    JOIN "CheckoutLine" cl ON cl."transactionId" = ct.id
    WHERE ct."groupId" = ${groupId}
      AND ct.status IN ('AWAITING_HANDOVER', 'COMPLETED')
      AND cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty" > 0
  `;
  return rows.map((row) => row.id);
}

/** Planned totals per item across ALL groups — the feasibility denominator. */
async function plannedPerItem(): Promise<Map<string, number>> {
  const rows = await db.groupAllocation.groupBy({
    by: ["itemId"],
    _sum: { plannedQty: true },
  });
  return new Map(rows.map((row) => [row.itemId, row._sum.plannedQty ?? 0]));
}

export async function listGroups(): Promise<GroupSummary[]> {
  const actor = await requireCapability("group.manage");

  const groups = await db.group.findMany({
    where: scopeFilter(actor),
    select: {
      id: true,
      name: true,
      gender: true,
      isPacked: true,
      leadPerson: { select: { sid: true, firstName: true, surname: true } },
      allocations: { select: { plannedQty: true } },
      checkouts: { select: { id: true } },
    },
    orderBy: { name: "asc" },
  });

  // One query for every group's open collections, rather than one per group.
  const withCheckouts = groups.filter((group) => group.checkouts.length > 0);
  const collected = new Set<string>();
  if (withCheckouts.length > 0) {
    const rows = await db.$queryRaw<Array<{ groupId: string }>>`
      SELECT DISTINCT ct."groupId" AS "groupId"
      FROM "CheckoutTransaction" ct
      JOIN "CheckoutLine" cl ON cl."transactionId" = ct.id
      WHERE ct."groupId" IS NOT NULL
        AND ct.status IN ('AWAITING_HANDOVER', 'COMPLETED')
        AND cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty" > 0
    `;
    for (const row of rows) collected.add(row.groupId);
  }

  return groups.map((group) => ({
    id: group.id,
    name: group.name,
    gender: group.gender,
    leadSid: group.leadPerson.sid,
    leadName: `${group.leadPerson.firstName} ${group.leadPerson.surname}`.trim(),
    itemCount: group.allocations.length,
    plannedUnits: group.allocations.reduce((sum, a) => sum + a.plannedQty, 0),
    isPacked: group.isPacked,
    hasCollected: collected.has(group.id),
  }));
}

export async function getGroup(id: string): Promise<GroupDetail> {
  const actor = await requireCapability("group.manage");

  const group = await db.group.findFirst({
    where: { id, ...scopeFilter(actor) },
    select: {
      id: true,
      name: true,
      gender: true,
      notes: true,
      isPacked: true,
      leadPerson: { select: { sid: true, firstName: true, surname: true } },
      allocations: {
        select: {
          id: true,
          itemId: true,
          plannedQty: true,
          packedQty: true,
          item: {
            select: {
              code: true,
              name: true,
              totalQty: true,
              rack: true,
              rowLetter: true,
              box: true,
            },
          },
        },
      },
    },
  });

  // Out-of-scope and not-found are the same answer, as everywhere else.
  if (!group) throw notFoundOrOutOfScope();

  const planned = await plannedPerItem();
  const openTransactionIds = await openTransactionsFor(db, group.id);

  const allocations: GroupAllocationRow[] = group.allocations
    .map((allocation) => {
      const plannedEverywhere = planned.get(allocation.itemId) ?? allocation.plannedQty;
      return {
        id: allocation.id,
        itemId: allocation.itemId,
        code: allocation.item.code,
        name: allocation.item.name,
        plannedQty: allocation.plannedQty,
        packedQty: allocation.packedQty,
        rack: allocation.item.rack,
        rowLetter: allocation.item.rowLetter,
        box: allocation.item.box,
        plannedEverywhere,
        totalQty: allocation.item.totalQty,
        overAllocated: plannedEverywhere > allocation.item.totalQty,
      };
    })
    // Walking order: rack → row → box. Unplaced items last, since they need
    // finding rather than fetching.
    .sort(byLocation);

  return {
    id: group.id,
    name: group.name,
    gender: group.gender,
    notes: group.notes,
    leadSid: group.leadPerson.sid,
    leadName: `${group.leadPerson.firstName} ${group.leadPerson.surname}`.trim(),
    itemCount: group.allocations.length,
    plannedUnits: group.allocations.reduce((sum, a) => sum + a.plannedQty, 0),
    isPacked: group.isPacked,
    hasCollected: openTransactionIds.length > 0,
    allocations,
    openTransactionIds,
  };
}

/** rack → row → box, with unplaced items at the end. */
function byLocation(a: GroupAllocationRow, b: GroupAllocationRow): number {
  const placed = (row: GroupAllocationRow) => (row.rack === null ? 1 : 0);
  if (placed(a) !== placed(b)) return placed(a) - placed(b);

  return (
    (a.rack ?? 0) - (b.rack ?? 0) ||
    (a.rowLetter ?? "").localeCompare(b.rowLetter ?? "") ||
    (a.box ?? 0) - (b.box ?? 0) ||
    a.code.localeCompare(b.code)
  );
}

/**
 * Resolves a lead SID to a person, applying the directory's hard rule.
 *
 * The group's gender governs scope, but the LEAD must also be someone the
 * caller could serve — otherwise a scoped admin could name a lead they are not
 * allowed to look up.
 */
async function resolveLead(
  tx: Prisma.TransactionClient,
  actor: Actor,
  sid: string,
  groupGender: Gender,
): Promise<{ id: string; sid: string; name: string; gender: Gender }> {
  const person = await tx.person.findUnique({
    where: { sid: sid.trim() },
    select: { id: true, sid: true, firstName: true, surname: true, gender: true, isActive: true },
  });

  // The directory is authoritative: no override, no "add them anyway" (A-09).
  if (!person) {
    throw new ServiceError(
      "NOT_FOUND",
      `SID ${sid.trim()} is not in the directory, so they cannot lead a group.`,
    );
  }
  requireSubjectInScope(actor, person.gender);

  if (!person.isActive) {
    throw new ServiceError("FORBIDDEN", "That person is inactive in the directory.");
  }
  if (person.gender !== groupGender) {
    throw new ServiceError(
      "VALIDATION_FAILED",
      `${person.firstName} ${person.surname} is not in the ${groupGender.toLowerCase()} list, so they cannot lead a ${groupGender.toLowerCase()} group.`,
    );
  }

  return {
    id: person.id,
    sid: person.sid,
    name: `${person.firstName} ${person.surname}`.trim(),
    gender: person.gender,
  };
}

export const createGroupSchema = z.object({
  name: z.string().trim().min(1, "Give the group a name").max(120),
  leadSid: z.string().trim().min(1, "Enter the lead's SID"),
  gender: z.enum(["GENTS", "LADIES"]),
  notes: z.string().trim().max(2000).optional(),
});

export async function createGroup(
  input: z.infer<typeof createGroupSchema>,
): Promise<{ id: string }> {
  const actor = await requireCapability("group.manage");
  const data = createGroupSchema.parse(input);
  requireSubjectInScope(actor, data.gender);

  return auditedTransaction(actor, async (tx) => {
    const existing = await tx.group.findUnique({
      where: { name: data.name },
      select: { id: true },
    });
    if (existing) {
      throw new ServiceError(
        "VALIDATION_FAILED",
        `There is already a group called "${data.name}".`,
      );
    }

    const lead = await resolveLead(tx, actor, data.leadSid, data.gender);

    const group = await tx.group.create({
      data: {
        name: data.name,
        leadPersonId: lead.id,
        gender: data.gender,
        notes: data.notes ?? null,
      },
      select: { id: true },
    });

    return {
      result: { id: group.id },
      audit: {
        action: "GROUP_CREATED",
        entityType: "Group",
        entityId: group.id,
        subjectPersonSid: lead.sid,
        summary: `Created group "${data.name}" (${data.gender}) led by SID ${lead.sid}`,
        data: { name: data.name, gender: data.gender, leadSid: lead.sid },
      },
    };
  });
}

export const updateGroupSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1, "Give the group a name").max(120),
  notes: z.string().trim().max(2000).optional(),
});

export async function updateGroup(
  input: z.infer<typeof updateGroupSchema>,
): Promise<void> {
  const actor = await requireCapability("group.manage");
  const data = updateGroupSchema.parse(input);

  await auditedTransaction(actor, async (tx) => {
    const before = await tx.group.findFirst({
      where: { id: data.id, gender: { in: visibleGenders(actor.genderScope) } },
      select: { id: true, name: true, gender: true },
    });
    if (!before) throw notFoundOrOutOfScope();

    const clash = await tx.group.findFirst({
      where: { name: data.name, id: { not: data.id } },
      select: { id: true },
    });
    if (clash) {
      throw new ServiceError(
        "VALIDATION_FAILED",
        `There is already a group called "${data.name}".`,
      );
    }

    await tx.group.update({
      where: { id: data.id },
      data: { name: data.name, notes: data.notes ?? null },
    });

    return {
      result: undefined,
      audit: {
        action: "GROUP_UPDATED",
        entityType: "Group",
        entityId: data.id,
        summary:
          before.name === data.name
            ? `Updated group "${data.name}"`
            : `Renamed group "${before.name}" to "${data.name}"`,
        data: { from: before.name, to: data.name },
      },
    };
  });
}

export const setLeadSchema = z.object({
  groupId: z.string().min(1),
  leadSid: z.string().trim().min(1, "Enter the lead's SID"),
});

/**
 * Changes the lead. Allowed only while the group holds nothing (Q-05).
 *
 * Once the group has collected, the loan is THEIRS. Reassigning it would
 * rewrite live check-out lines, move someone's overdue obligations onto a
 * person who never stood at the desk, and leave the audit trail saying two
 * different things about who took the items. The path is to return under the
 * original lead and check out again under the new one — slower, and correct.
 */
export async function setLead(input: z.infer<typeof setLeadSchema>): Promise<void> {
  const actor = await requireCapability("group.manage");
  const data = setLeadSchema.parse(input);

  await auditedTransaction(actor, async (tx) => {
    const group = await tx.group.findFirst({
      where: { id: data.groupId, gender: { in: visibleGenders(actor.genderScope) } },
      select: {
        id: true,
        name: true,
        gender: true,
        leadPersonId: true,
        leadPerson: { select: { sid: true, firstName: true, surname: true } },
      },
    });
    if (!group) throw notFoundOrOutOfScope();

    // Re-read inside the transaction: a collection may have happened between
    // the screen rendering and this submit.
    const open = await openTransactionsFor(tx, group.id);
    if (open.length > 0) {
      throw new ServiceError(
        "INVALID_STATE",
        `${group.name} has already collected and still has items out, so the lead cannot change. Return the items under ${group.leadPerson.sid} first, then check them out again under the new lead.`,
      );
    }

    const lead = await resolveLead(tx, actor, data.leadSid, group.gender);

    if (lead.id === group.leadPersonId) {
      throw new ServiceError(
        "VALIDATION_FAILED",
        `SID ${lead.sid} already leads ${group.name}.`,
      );
    }

    await tx.group.update({
      where: { id: group.id },
      data: { leadPersonId: lead.id },
    });

    return {
      result: undefined,
      audit: {
        action: "GROUP_LEAD_CHANGED",
        entityType: "Group",
        entityId: group.id,
        subjectPersonSid: lead.sid,
        summary: `${group.name}: lead changed from SID ${group.leadPerson.sid} to SID ${lead.sid}`,
        data: { from: group.leadPerson.sid, to: lead.sid, group: group.name },
      },
    };
  });
}

export const setAllocationSchema = z.object({
  groupId: z.string().min(1),
  itemId: z.string().min(1),
  /** Zero removes the line — "we no longer need this" is not a nil quantity. */
  plannedQty: z.number().int().min(0).max(100_000),
});

export async function setAllocation(
  input: z.infer<typeof setAllocationSchema>,
): Promise<void> {
  const actor = await requireCapability("group.manage");
  const data = setAllocationSchema.parse(input);

  await auditedTransaction(actor, async (tx) => {
    const group = await tx.group.findFirst({
      where: { id: data.groupId, gender: { in: visibleGenders(actor.genderScope) } },
      select: { id: true, name: true },
    });
    if (!group) throw notFoundOrOutOfScope();

    const item = await tx.item.findUnique({
      where: { id: data.itemId },
      select: { id: true, code: true, name: true, isActive: true, totalQty: true },
    });
    if (!item || !item.isActive) {
      throw new ServiceError("NOT_FOUND", "That item no longer exists.");
    }

    /**
     * NO LOCK AND NO AVAILABILITY CHECK, on purpose.
     *
     * A plan reserves nothing. Locking here would serialise planning against
     * the live desk for no benefit, and refusing on availability would block a
     * plan that is perfectly valid by the time the day arrives.
     */
    const existing = await tx.groupAllocation.findUnique({
      where: { groupId_itemId: { groupId: group.id, itemId: item.id } },
      select: { id: true, plannedQty: true },
    });

    if (data.plannedQty === 0) {
      if (!existing) {
        throw new ServiceError("NOT_FOUND", `${item.code} is not on this group's list.`);
      }
      await tx.groupAllocation.delete({ where: { id: existing.id } });

      return {
        result: undefined,
        audit: {
          action: "GROUP_ALLOCATION_CHANGED",
          entityType: "Group",
          entityId: group.id,
          summary: `${group.name}: removed ${item.code} ${item.name}`,
          data: { code: item.code, from: existing.plannedQty, to: 0 },
        },
      };
    }

    await tx.groupAllocation.upsert({
      where: { groupId_itemId: { groupId: group.id, itemId: item.id } },
      create: { groupId: group.id, itemId: item.id, plannedQty: data.plannedQty },
      update: { plannedQty: data.plannedQty },
    });

    return {
      result: undefined,
      audit: {
        action: "GROUP_ALLOCATION_CHANGED",
        entityType: "Group",
        entityId: group.id,
        summary: existing
          ? `${group.name}: ${item.code} planned ${existing.plannedQty} → ${data.plannedQty}`
          : `${group.name}: added ${item.code} ${item.name} × ${data.plannedQty}`,
        data: { code: item.code, from: existing?.plannedQty ?? 0, to: data.plannedQty },
      },
    };
  });
}

export const setPackedSchema = z.object({
  groupId: z.string().min(1),
  itemId: z.string().min(1),
  /** Null clears it — "not packed yet" is different from "packed zero". */
  packedQty: z.number().int().min(0).max(100_000).nullable(),
});

export async function setPacked(
  input: z.infer<typeof setPackedSchema>,
): Promise<void> {
  const actor = await requireCapability("group.manage");
  const data = setPackedSchema.parse(input);

  await auditedTransaction(actor, async (tx) => {
    const group = await tx.group.findFirst({
      where: { id: data.groupId, gender: { in: visibleGenders(actor.genderScope) } },
      select: { id: true, name: true },
    });
    if (!group) throw notFoundOrOutOfScope();

    const allocation = await tx.groupAllocation.findUnique({
      where: { groupId_itemId: { groupId: group.id, itemId: data.itemId } },
      select: { id: true, plannedQty: true, item: { select: { code: true, name: true } } },
    });
    if (!allocation) {
      throw new ServiceError("NOT_FOUND", "That item is not on this group's list.");
    }

    await tx.groupAllocation.update({
      where: { id: allocation.id },
      data:
        data.packedQty === null
          ? { packedQty: null, packedAt: null, packedByUserId: null }
          : { packedQty: data.packedQty, packedAt: new Date(), packedByUserId: actor.id },
    });

    const short =
      data.packedQty !== null && data.packedQty !== allocation.plannedQty
        ? ` (planned ${allocation.plannedQty})`
        : "";

    return {
      result: undefined,
      audit: {
        action: "GROUP_PACKED",
        entityType: "Group",
        entityId: group.id,
        summary:
          data.packedQty === null
            ? `${group.name}: cleared packed count for ${allocation.item.code}`
            : `${group.name}: packed ${data.packedQty} × ${allocation.item.code}${short}`,
        data: {
          code: allocation.item.code,
          packedQty: data.packedQty,
          plannedQty: allocation.plannedQty,
        },
      },
    };
  });
}

/** Marks the whole group packed, or reopens it. */
export async function setGroupPacked(
  groupId: string,
  isPacked: boolean,
): Promise<void> {
  const actor = await requireCapability("group.manage");

  await auditedTransaction(actor, async (tx) => {
    const group = await tx.group.findFirst({
      where: { id: groupId, gender: { in: visibleGenders(actor.genderScope) } },
      select: {
        id: true,
        name: true,
        allocations: { select: { plannedQty: true, packedQty: true } },
      },
    });
    if (!group) throw notFoundOrOutOfScope();

    if (isPacked && group.allocations.length === 0) {
      throw new ServiceError(
        "VALIDATION_FAILED",
        "This group has nothing on its list, so there is nothing to pack.",
      );
    }

    await tx.group.update({ where: { id: group.id }, data: { isPacked } });

    // Recorded, not refused: a group can legitimately be marked packed while
    // short, as long as somebody has SEEN that it is short.
    const short = group.allocations.filter(
      (a) => (a.packedQty ?? 0) !== a.plannedQty,
    ).length;

    return {
      result: undefined,
      audit: {
        action: "GROUP_PACKED",
        entityType: "Group",
        entityId: group.id,
        summary: isPacked
          ? `${group.name}: marked packed${short > 0 ? `, ${short} line(s) not matching plan` : ""}`
          : `${group.name}: reopened for packing`,
        data: { isPacked, linesNotMatchingPlan: short },
      },
    };
  });
}

export interface FeasibilityRow {
  itemId: string;
  code: string;
  name: string;
  totalQty: number;
  plannedUnits: number;
  shortfall: number;
  groupCount: number;
}

/**
 * Total planned across all groups versus stock (FR-71).
 *
 * Reported so over-allocation is caught while there is still time to source
 * more, rather than at 9am when the fourth group finds the shelf empty. It
 * reports; it never repairs and never blocks.
 */
export async function getFeasibility(): Promise<FeasibilityRow[]> {
  await requireCapability("group.manage");

  const rows = await db.$queryRaw<
    Array<{
      itemId: string;
      code: string;
      name: string;
      totalQty: number;
      plannedUnits: bigint;
      groupCount: bigint;
    }>
  >`
    SELECT i.id AS "itemId", i.code, i.name, i."totalQty",
           SUM(ga."plannedQty")::bigint AS "plannedUnits",
           COUNT(DISTINCT ga."groupId")::bigint AS "groupCount"
    FROM "GroupAllocation" ga
    JOIN "Item" i ON i.id = ga."itemId"
    GROUP BY i.id, i.code, i.name, i."totalQty"
    HAVING SUM(ga."plannedQty") > i."totalQty"
    ORDER BY SUM(ga."plannedQty") - i."totalQty" DESC
  `;

  return rows.map((row) => ({
    itemId: row.itemId,
    code: row.code,
    name: row.name,
    totalQty: row.totalQty,
    plannedUnits: Number(row.plannedUnits),
    shortfall: Number(row.plannedUnits) - row.totalQty,
    groupCount: Number(row.groupCount),
  }));
}

export interface LeadGroup {
  id: string;
  name: string;
  isPacked: boolean;
  allocations: Array<{
    itemId: string;
    code: string;
    name: string;
    plannedQty: number;
    rack: number | null;
    rowLetter: string | null;
    box: number | null;
    /** Units this group already has out, so nothing is handed over twice. */
    alreadyOut: number;
  }>;
}

/**
 * The desk-side lookup: does this SID lead a group? (FR-72)
 *
 * Called from the ordinary check-out entry point — there is deliberately no
 * "PNY mode" for a volunteer to remember to switch into. Returns null for the
 * overwhelmingly common case of someone who leads nothing, and the caller
 * simply carries on.
 */
export async function findGroupForLead(sid: string): Promise<LeadGroup | null> {
  const actor = await requireCapability("group.checkout");

  const group = await db.group.findFirst({
    where: {
      leadPerson: { sid: sid.trim() },
      gender: { in: visibleGenders(actor.genderScope) },
    },
    select: {
      id: true,
      name: true,
      isPacked: true,
      allocations: {
        select: {
          itemId: true,
          plannedQty: true,
          item: {
            select: {
              code: true,
              name: true,
              rack: true,
              rowLetter: true,
              box: true,
            },
          },
        },
      },
    },
  });

  if (!group) return null;

  /**
   * What this group already has out.
   *
   * A lead collecting twice in a day must be able to see it, or a second
   * confirmation quietly doubles the handover (docs/10, edge cases).
   */
  const outRows = await db.$queryRaw<Array<{ itemId: string; out: bigint }>>`
    SELECT cl."itemId" AS "itemId",
           SUM(cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty")::bigint AS out
    FROM "CheckoutLine" cl
    JOIN "CheckoutTransaction" ct ON ct.id = cl."transactionId"
    WHERE ct."groupId" = ${group.id}
      AND ct.status IN ('AWAITING_HANDOVER', 'COMPLETED')
      AND cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty" > 0
    GROUP BY cl."itemId"
  `;
  const out = new Map(outRows.map((row) => [row.itemId, Number(row.out)]));

  const allocations = group.allocations
    .map((allocation) => ({
      itemId: allocation.itemId,
      code: allocation.item.code,
      name: allocation.item.name,
      plannedQty: allocation.plannedQty,
      rack: allocation.item.rack,
      rowLetter: allocation.item.rowLetter,
      box: allocation.item.box,
      alreadyOut: out.get(allocation.itemId) ?? 0,
    }))
    .sort((a, b) => {
      const placed = (row: { rack: number | null }) => (row.rack === null ? 1 : 0);
      return (
        placed(a) - placed(b) ||
        (a.rack ?? 0) - (b.rack ?? 0) ||
        (a.rowLetter ?? "").localeCompare(b.rowLetter ?? "") ||
        (a.box ?? 0) - (b.box ?? 0) ||
        a.code.localeCompare(b.code)
      );
    });

  return { id: group.id, name: group.name, isPacked: group.isPacked, allocations };
}
