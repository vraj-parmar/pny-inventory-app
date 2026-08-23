import { db } from "@/lib/db";
import { planCostumeImport } from "@/lib/import/costumes";
import { requireCapability } from "@/lib/service";

/**
 * Applying a costume-inventory paste.
 *
 * The planner is pure and lives in `@/lib/import/costumes` — sheet text in,
 * plan out, no database. Preview and apply run the SAME planner, so what a
 * reviewer sees on screen is exactly what gets written.
 */

export interface CostumeImportResult {
  bagsCreated: number;
  itemsCreated: number;
  itemsUpdated: number;
  placements: number;
}

/**
 * Applies the plan. Idempotent — pasting the same block twice changes nothing
 * the second time — and never deletes a bag or costume it was not told about.
 */
export async function applyCostumeImport(input: string): Promise<CostumeImportResult> {
  await requireCapability("item.manage");
  const plan = planCostumeImport(input);

  const totals = new Map<string, { name: string; qty: number }>();
  for (const row of plan.rows) {
    const existing = totals.get(row.code);
    totals.set(row.code, { name: existing?.name ?? row.name, qty: (existing?.qty ?? 0) + row.qty });
  }

  const result: CostumeImportResult = { bagsCreated: 0, itemsCreated: 0, itemsUpdated: 0, placements: 0 };

  await db.$transaction(
    async (tx) => {
      for (const [code, { name, qty }] of totals) {
        const existing = await tx.item.findUnique({ where: { code }, select: { id: true } });
        if (existing) {
          await tx.item.update({ where: { id: existing.id }, data: { name, totalQty: qty } });
          result.itemsUpdated++;
        } else {
          /**
           * `seq` is required and unique per type, but costumes now carry the
           * team's own id in `code`, so the sequence is only a leftover key.
           * Take the next free one rather than parsing a number out of "5A2".
           */
          const max = await tx.item.aggregate({ where: { type: "COSTUME" }, _max: { seq: true } });
          await tx.item.create({
            data: { code, name, type: "COSTUME", seq: (max._max.seq ?? 0) + 1, totalQty: qty },
          });
          result.itemsCreated++;
        }
      }

      for (const label of new Set(plan.rows.map((r) => r.bag))) {
        const existing = await tx.bag.findUnique({ where: { label }, select: { id: true } });
        if (!existing) {
          await tx.bag.create({ data: { label } });
          result.bagsCreated++;
        }
      }

      // Sequential, NOT Promise.all: a transaction is a single connection, and
      // concurrent queries on one interleave unpredictably — removed outright
      // in pg@9. Same reason the directory import does it this way.
      for (const row of plan.rows) {
        const bag = await tx.bag.findUniqueOrThrow({ where: { label: row.bag }, select: { id: true } });
        const item = await tx.item.findUniqueOrThrow({ where: { code: row.code }, select: { id: true } });
        await tx.bagItem.upsert({
          where: { bagId_itemId: { bagId: bag.id, itemId: item.id } },
          create: { bagId: bag.id, itemId: item.id, qty: row.qty },
          update: { qty: row.qty },
        });
        result.placements++;
      }
    },
    { timeout: 120_000 },
  );

  return result;
}
