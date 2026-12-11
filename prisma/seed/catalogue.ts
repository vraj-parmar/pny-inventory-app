import { PrismaPg } from "@prisma/adapter-pg";
import { readFileSync, writeFileSync } from "node:fs";

import { PrismaClient } from "../../src/generated/prisma/client";

/**
 * The catalogue in and out, as files.
 *
 * The schema reset wipes the item tables so they can be rebuilt clean. This is
 * the safety net either side of that, and the way to load a catalogue into any
 * database afterwards — production included, where the paste screens will not
 * exist until the UI rebuild reaches them.
 *
 *   npx tsx prisma/seed/catalogue.ts export props     [file]
 *   npx tsx prisma/seed/catalogue.ts export costumes  [file]
 *   npx tsx prisma/seed/catalogue.ts import props     [file]
 *   npx tsx prisma/seed/catalogue.ts import costumes  [file]
 *
 * The two worlds keep their own shapes because they are genuinely different
 * (AD-21). A prop is one catalogue row with a stock count. A costume is a
 * catalogue row that may also sit in one or more bags, so its file is one line
 * per placement.
 *
 * EVERY ITEM IS EXPORTED, including costumes in no bag — 6 of 15 in the dev
 * database. A placement-based dump cannot see those, and re-importing from one
 * would quietly delete them. They are written with an empty bag column and
 * reload as catalogue entries with no placement, which is what they were.
 *
 * Damaged and lost counts round-trip too. They are real state, not derived, and
 * losing them would silently return written-off stock to availability.
 */

const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const DEFAULTS = {
  props: "prisma/data/props.tsv",
  costumes: "prisma/data/costumes.tsv",
} as const;

/** Header names the existing catalogue importer already recognises. */
const PROP_HEADER = ["Code", "Name", "TotalQty", "DamagedQty", "LostQty"].join("\t");

async function exportProps(file: string) {
  const items = await db.item.findMany({
    where: { type: "PROP" },
    orderBy: { seq: "asc" },
    select: { code: true, name: true, totalQty: true, damagedQty: true, lostQty: true },
  });

  const lines = items.map((i) =>
    [i.code, i.name, i.totalQty, i.damagedQty, i.lostQty].join("\t"),
  );
  writeFileSync(file, [PROP_HEADER, ...lines].join("\n") + "\n");

  console.log(`  wrote ${file}`);
  console.log(`    props:      ${items.length}`);
  console.log(`    units:      ${items.reduce((n, i) => n + i.totalQty, 0)}`);
  console.log(`    written off: ${items.reduce((n, i) => n + i.damagedQty + i.lostQty, 0)}`);
}

async function exportCostumes(file: string) {
  const items = await db.item.findMany({
    where: { type: "COSTUME" },
    orderBy: { code: "asc" },
    select: {
      code: true,
      name: true,
      totalQty: true,
      bagItems: { select: { qty: true, bag: { select: { label: true } } } },
    },
  });

  const lines: string[] = [];
  let placed = 0;
  let unplaced = 0;

  for (const item of items) {
    if (item.bagItems.length === 0) {
      lines.push(["", item.code, item.name, item.totalQty].join("\t"));
      unplaced++;
      continue;
    }
    for (const placement of item.bagItems) {
      lines.push([placement.bag.label, item.code, item.name, placement.qty].join("\t"));
      placed++;
    }
  }

  lines.sort((a, b) => {
    const [bagA = "", codeA = ""] = a.split("\t");
    const [bagB = "", codeB = ""] = b.split("\t");
    return bagA.localeCompare(bagB, undefined, { numeric: true }) || codeA.localeCompare(codeB);
  });

  writeFileSync(file, lines.join("\n") + "\n");

  console.log(`  wrote ${file}`);
  console.log(`    costumes:   ${items.length}`);
  console.log(`    placements: ${placed}`);
  console.log(`    in no bag:  ${unplaced}  (empty bag column, so they survive)`);
  console.log(`    bags:       ${await db.bag.count()}`);
}

async function importProps(file: string) {
  const rows = readFileSync(file, "utf8")
    .split("\n")
    .slice(1) // header
    .map((line) => line.split("\t"))
    .filter((cells) => (cells[0] ?? "").trim() !== "");

  let created = 0;
  let updated = 0;

  await db.$transaction(
    async (tx) => {
      for (const cells of rows) {
        const code = (cells[0] ?? "").trim();
        const name = (cells[1] ?? "").trim() || code;
        const totalQty = int(cells[2]);
        const damagedQty = int(cells[3]);
        const lostQty = int(cells[4]);

        const existing = await tx.item.findUnique({ where: { code }, select: { id: true } });
        if (existing) {
          await tx.item.update({
            where: { id: existing.id },
            data: { name, totalQty, damagedQty, lostQty },
          });
          updated++;
        } else {
          const max = await tx.item.aggregate({ where: { type: "PROP" }, _max: { seq: true } });
          await tx.item.create({
            data: {
              code,
              name,
              type: "PROP",
              seq: (max._max.seq ?? 0) + 1,
              totalQty,
              damagedQty,
              lostQty,
            },
          });
          created++;
        }
      }
    },
    { timeout: 120_000 },
  );

  console.log(`  read ${file}`);
  console.log(`    created: ${created}`);
  console.log(`    updated: ${updated}`);
}

async function importCostumes(file: string) {
  const rows = readFileSync(file, "utf8")
    .split("\n")
    .map((line) => line.split("\t"))
    .filter((cells) => (cells[1] ?? "").trim() !== "");

  /**
   * Stock is counted on the ITEM, never on the bag, so a costume's totalQty is
   * the SUM of its quantities across every bag holding it. Worked out up front
   * because a costume can appear on several lines and each one only knows its
   * own share.
   */
  const totals = new Map<string, { name: string; qty: number }>();
  for (const cells of rows) {
    const code = (cells[1] ?? "").trim();
    const name = (cells[2] ?? "").trim() || code;
    const qty = int(cells[3]);
    const current = totals.get(code);
    totals.set(code, { name: current?.name ?? name, qty: (current?.qty ?? 0) + qty });
  }

  let created = 0;
  let updated = 0;
  let placements = 0;
  const bagIds = new Map<string, string>();

  await db.$transaction(
    async (tx) => {
      // Sequential, NOT Promise.all: a transaction is one connection, and
      // concurrent queries on it interleave unpredictably.
      for (const [code, { name, qty }] of totals) {
        const existing = await tx.item.findUnique({ where: { code }, select: { id: true } });
        if (existing) {
          /**
           * The file is the truth, including for a costume already on record.
           * Creating-only left a stale quantity behind — a re-import that was
           * meant to correct a count silently kept the wrong one.
           */
          await tx.item.update({ where: { id: existing.id }, data: { name, totalQty: qty } });
          updated++;
        } else {
          const max = await tx.item.aggregate({ where: { type: "COSTUME" }, _max: { seq: true } });
          await tx.item.create({
            data: { code, name, type: "COSTUME", seq: (max._max.seq ?? 0) + 1, totalQty: qty },
          });
          created++;
        }
      }

      for (const cells of rows) {
        const bagLabel = (cells[0] ?? "").trim();
        const code = (cells[1] ?? "").trim();
        const qty = int(cells[3]);
        if (bagLabel === "") continue;

        let bagId = bagIds.get(bagLabel);
        if (!bagId) {
          const bag = await tx.bag.upsert({
            where: { label: bagLabel },
            create: { label: bagLabel },
            update: {},
            select: { id: true },
          });
          bagId = bag.id;
          bagIds.set(bagLabel, bagId);
        }

        const item = await tx.item.findUniqueOrThrow({ where: { code }, select: { id: true } });

        /**
         * A costume MOVES between bags; it is never in two at once.
         *
         * This upserted on `(bagId, itemId)`, so re-importing a sheet where a
         * costume had moved from Bag 1 to Bag 7B created the new placement and
         * LEFT THE OLD ONE. The costume was then in two bags, the shelving list
         * started offering "Bag 1 or Bag 7B", and nothing recorded which it
         * actually came out of — quietly destroying the provenance the bag
         * exists to provide.
         *
         * Clearing the others first makes a re-import a move. The unique index
         * on `itemId` enforces the same rule in the database, so a future
         * writer that forgets this fails loudly rather than duplicating.
         */
        await tx.bagItem.deleteMany({
          where: { itemId: item.id, bagId: { not: bagId } },
        });
        await tx.bagItem.upsert({
          where: { itemId: item.id },
          create: { bagId, itemId: item.id, qty },
          update: { bagId, qty },
        });
        placements++;
      }
    },
    { timeout: 120_000 },
  );

  console.log(`  read ${file}`);
  console.log(`    costumes created: ${created}`);
  console.log(`    costumes updated: ${updated}`);
  console.log(`    placements:       ${placements}`);
  console.log(`    bags:             ${bagIds.size}`);
}

function int(cell: string | undefined): number {
  const n = Number.parseInt((cell ?? "").trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

async function main() {
  const [mode, world, file] = process.argv.slice(2);
  if (world !== "props" && world !== "costumes") {
    throw new Error("Usage: prisma/seed/catalogue.ts export|import props|costumes [file]");
  }
  const path = file ?? DEFAULTS[world];

  if (mode === "export") return world === "props" ? exportProps(path) : exportCostumes(path);
  if (mode === "import") return world === "props" ? importProps(path) : importCostumes(path);
  throw new Error("Usage: prisma/seed/catalogue.ts export|import props|costumes [file]");
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
