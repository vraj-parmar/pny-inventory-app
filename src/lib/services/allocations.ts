import { db } from "@/lib/db";
import { ServiceError } from "@/lib/errors";
import type { SkippedRow } from "@/lib/paste";
import {
  planBoxAllocations,
  planCostumeAllocations,
  type BoxAllocationPlan,
  type CostumeAllocationPlan,
} from "@/lib/import/allocations";
import { requireCapability } from "@/lib/service";
import { auditedTransaction } from "@/lib/tx";

/**
 * Applying an allocation paste.
 *
 * The planner is pure and lives in `@/lib/import/allocations`. This is the half
 * that has to meet the database: resolving an event name, a SID and an item
 * code to real rows, and refusing gracefully when one of them is a typo.
 *
 * A ROW THAT CANNOT BE RESOLVED IS SKIPPED AND REPORTED, not fatal. Somebody
 * mistyping one SID must not stop the other three hundred loading — and the
 * skipped list, with a reason per row, is what tells them which one.
 *
 * A COLLECTED BOX IS NEVER REWRITTEN. Once a lead has walked off with Box 12,
 * changing what the system thinks was in it makes the record disagree with the
 * physical world, and the return desk will then argue with the person holding
 * it. Those rows are refused with a reason.
 */

export interface ApplyAllocationsResult {
  boxesCreated: number;
  boxesUpdated: number;
  itemsPlaced: number;
  allocationsCreated: number;
  allocationsUpdated: number;
  /**
   * Boxes that had been packed and were put back in the queue.
   *
   * Reported rather than left silent: somebody has physically counted those
   * crates, and a paste that quietly discards that work is one nobody finds out
   * about until the packing team is asked why a box is unticked.
   */
  packingReset: number;
  /** Rows the planner dropped, plus rows nothing in the database matched. */
  skipped: SkippedRow[];
  warnings: string[];
}

/** Preview and apply run the SAME planner, so the screen cannot lie. */
export function previewBoxAllocations(input: string): BoxAllocationPlan {
  return planBoxAllocations(input);
}

export function previewCostumeAllocations(input: string): CostumeAllocationPlan {
  return planCostumeAllocations(input);
}

/** Events are matched on code or name, case-insensitively, both trimmed. */
async function eventIndex(): Promise<Map<string, string>> {
  const events = await db.event.findMany({ select: { id: true, code: true, name: true } });
  const index = new Map<string, string>();
  for (const event of events) {
    index.set(event.code.trim().toLowerCase(), event.id);
    index.set(event.name.trim().toLowerCase(), event.id);
  }
  return index;
}

export async function applyBoxAllocations(input: string): Promise<ApplyAllocationsResult> {
  const actor = await requireCapability("item.manage");
  const plan = planBoxAllocations(input);

  const result: ApplyAllocationsResult = {
    boxesCreated: 0,
    boxesUpdated: 0,
    itemsPlaced: 0,
    allocationsCreated: 0,
    allocationsUpdated: 0,
    packingReset: 0,
    skipped: [...plan.skipped],
    warnings: [...plan.warnings],
  };

  if (plan.rows.length === 0) {
    throw new ServiceError(
      "VALIDATION_FAILED",
      `Nothing usable in that paste — ${plan.skipped.length} row(s) were not ready. ` +
        "Columns are Event, Box, Lead SID, Group, Item code, Quantity.",
    );
  }

  const events = await eventIndex();

  const sids = [...new Set(plan.rows.map((r) => r.leadSid))];
  const people = await db.person.findMany({
    where: { sid: { in: sids } },
    select: { id: true, sid: true },
  });
  const personBySid = new Map(people.map((p) => [p.sid, p.id]));

  const codes = [...new Set(plan.rows.map((r) => r.code))];
  const items = await db.item.findMany({
    where: { code: { in: codes } },
    select: { id: true, code: true },
  });
  const itemByCode = new Map(items.map((i) => [i.code, i.id]));

  // Group by box so each is created once, then filled.
  const byBox = new Map<
    string,
    {
      eventId: string;
      label: string;
      leadPersonId: string;
      groupName: string | null;
      lines: Array<{ itemId: string; qty: number }>;
    }
  >();

  for (const row of plan.rows) {
    const eventId = events.get(row.event.trim().toLowerCase());
    if (!eventId) {
      result.skipped.push({ lineNumber: 0, reason: `Box ${row.boxLabel}: no event called "${row.event}"` });
      continue;
    }
    const leadPersonId = personBySid.get(row.leadSid);
    if (!leadPersonId) {
      result.skipped.push({ lineNumber: 0, reason: `Box ${row.boxLabel}: SID ${row.leadSid} is not in the directory` });
      continue;
    }
    const itemId = itemByCode.get(row.code);
    if (!itemId) {
      result.skipped.push({ lineNumber: 0, reason: `Box ${row.boxLabel}: no item with code ${row.code}` });
      continue;
    }

    const key = `${eventId}\u0000${row.boxLabel}`;
    const box = byBox.get(key) ?? {
      eventId,
      label: row.boxLabel,
      leadPersonId,
      groupName: row.groupName,
      lines: [],
    };
    box.lines.push({ itemId, qty: row.qty });
    byBox.set(key, box);
  }

  if (byBox.size === 0) {
    throw new ServiceError(
      "VALIDATION_FAILED",
      "None of those rows matched an event, a SID and an item code. Nothing was written.",
    );
  }

  await auditedTransaction(
    actor,
    async (tx) => {
      // Sequential, NOT Promise.all: a transaction is one connection, and
      // concurrent queries on it interleave unpredictably.
      for (const box of byBox.values()) {
        const existing = await tx.box.findUnique({
          where: { eventId_label: { eventId: box.eventId, label: box.label } },
          select: { id: true, collectedAt: true, isPacked: true },
        });

        if (existing?.collectedAt) {
          // Already handed over. Rewriting it would make the record disagree
          // with what somebody is physically holding.
          result.skipped.push({
            lineNumber: 0,
            reason: `Box ${box.label} has already been collected — left untouched`,
          });
          continue;
        }

        let boxId: string;
        if (existing) {
          /**
           * The sheet wins, and the packing goes with it.
           *
           * Whatever was counted was counted against the OLD plan, so leaving
           * `isPacked` set would leave the desk handing over numbers taken from
           * a box that has since changed. Back in the queue it goes, and the
           * count is reported so nobody's work disappears quietly.
           */
          if (existing.isPacked) result.packingReset++;

          await tx.box.update({
            where: { id: existing.id },
            data: {
              leadPersonId: box.leadPersonId,
              groupName: box.groupName,
              isPacked: false,
              packedAt: null,
              packedByUserId: null,
            },
          });
          // Replace the contents wholesale: the paste is the plan, and a box
          // that lost an item must actually lose it.
          await tx.boxItem.deleteMany({ where: { boxId: existing.id } });
          boxId = existing.id;
          result.boxesUpdated++;
        } else {
          const created = await tx.box.create({
            data: {
              eventId: box.eventId,
              label: box.label,
              leadPersonId: box.leadPersonId,
              groupName: box.groupName,
            },
            select: { id: true },
          });
          boxId = created.id;
          result.boxesCreated++;
        }

        for (const line of box.lines) {
          await tx.boxItem.upsert({
            where: { boxId_itemId: { boxId, itemId: line.itemId } },
            create: { boxId, itemId: line.itemId, plannedQty: line.qty },
            update: { plannedQty: line.qty },
          });
          result.itemsPlaced++;
        }
      }

      return {
        result: undefined,
        audit: {
          action: "GROUP_ALLOCATION_CHANGED",
          entityType: "Box",
          summary:
            `Box allocations pasted: ${result.boxesCreated} created, ${result.boxesUpdated} updated, ` +
            `${result.itemsPlaced} placement(s), ${result.skipped.length} row(s) skipped`,
          data: {
            created: result.boxesCreated,
            updated: result.boxesUpdated,
            placements: result.itemsPlaced,
            skipped: result.skipped.length,
          },
        },
      };
    },
    { timeoutMs: 120_000 },
  );

  return result;
}

export async function applyCostumeAllocations(input: string): Promise<ApplyAllocationsResult> {
  const actor = await requireCapability("item.manage");
  const plan = planCostumeAllocations(input);

  const result: ApplyAllocationsResult = {
    boxesCreated: 0,
    boxesUpdated: 0,
    itemsPlaced: 0,
    allocationsCreated: 0,
    allocationsUpdated: 0,
    packingReset: 0,
    skipped: [...plan.skipped],
    warnings: [...plan.warnings],
  };

  if (plan.rows.length === 0) {
    throw new ServiceError(
      "VALIDATION_FAILED",
      `Nothing usable in that paste — ${plan.skipped.length} row(s) were not ready. ` +
        "Columns are Event, SID, Costume code.",
    );
  }

  const events = await eventIndex();

  const sids = [...new Set(plan.rows.map((r) => r.sid))];
  const people = await db.person.findMany({
    where: { sid: { in: sids } },
    select: { id: true, sid: true },
  });
  const personBySid = new Map(people.map((p) => [p.sid, p.id]));

  const codes = [...new Set(plan.rows.map((r) => r.code))];
  const items = await db.item.findMany({
    where: { code: { in: codes } },
    select: { id: true, code: true },
  });
  const itemByCode = new Map(items.map((i) => [i.code, i.id]));

  const resolved: Array<{ eventId: string; personId: string; itemId: string; sid: string }> = [];

  for (const row of plan.rows) {
    const eventId = events.get(row.event.trim().toLowerCase());
    if (!eventId) {
      result.skipped.push({ lineNumber: 0, reason: `SID ${row.sid}: no event called "${row.event}"` });
      continue;
    }
    const personId = personBySid.get(row.sid);
    if (!personId) {
      result.skipped.push({ lineNumber: 0, reason: `SID ${row.sid} is not in the directory` });
      continue;
    }
    const itemId = itemByCode.get(row.code);
    if (!itemId) {
      result.skipped.push({ lineNumber: 0, reason: `SID ${row.sid}: no costume with code ${row.code}` });
      continue;
    }
    resolved.push({ eventId, personId, itemId, sid: row.sid });
  }

  if (resolved.length === 0) {
    throw new ServiceError(
      "VALIDATION_FAILED",
      "None of those rows matched an event, a SID and a costume code. Nothing was written.",
    );
  }

  await auditedTransaction(
    actor,
    async (tx) => {
      for (const row of resolved) {
        /**
         * Matched on the PIECE, not on the person.
         *
         * This used to look up "the costume this person has for this day" and
         * overwrite it, which was right while that phrase named one garment.
         * A person can now hold an outfit — a costume, its jewellery, a
         * headpiece — so a paste line is about one piece and must leave their
         * other pieces alone. Looking up by person would have made every line
         * fight the last one, and a Rajasthani outfit would have come out as
         * whichever of the two rows happened to be applied second.
         */
        const existing = await tx.costumeAllocation.findUnique({
          where: {
            eventId_personId_itemId: {
              eventId: row.eventId,
              personId: row.personId,
              itemId: row.itemId,
            },
          },
          select: { id: true, collectedAt: true },
        });

        if (existing?.collectedAt) {
          result.skipped.push({
            lineNumber: 0,
            reason: `SID ${row.sid} has already collected that costume — left untouched`,
          });
          continue;
        }

        if (existing) {
          // Already exactly this. A re-paste is not a change.
          result.allocationsUpdated++;
        } else {
          await tx.costumeAllocation.create({
            data: { eventId: row.eventId, personId: row.personId, itemId: row.itemId },
          });
          result.allocationsCreated++;
        }
      }

      return {
        result: undefined,
        audit: {
          action: "GROUP_ALLOCATION_CHANGED",
          entityType: "CostumeAllocation",
          summary:
            `Costume allocations pasted: ${result.allocationsCreated} created, ` +
            `${result.allocationsUpdated} updated, ${result.skipped.length} row(s) skipped`,
          data: {
            created: result.allocationsCreated,
            updated: result.allocationsUpdated,
            skipped: result.skipped.length,
          },
        },
      };
    },
    { timeoutMs: 120_000 },
  );

  return result;
}
