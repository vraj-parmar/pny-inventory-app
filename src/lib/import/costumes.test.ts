import { describe, expect, it } from "vitest";

import { planCostumeImport } from "@/lib/import/costumes";

/**
 * The planner, against rows taken verbatim from the owner's live sheet.
 *
 * That sheet is a working document, not an export: of roughly 150 rows only
 * about 25 carry both a bag label and an id, and the id column is full of
 * `#VALUE!` and `#REF!` formula errors. The property that matters most here is
 * that none of that is fatal — an importer which refuses the file because most
 * of it is unfinished is an importer nobody can use before the event.
 */

const HEADER = "yellow bag label\tID\tItem\tQuantity";
const sheet = (...rows: string[]) => [HEADER, ...rows].join("\n");

describe("planCostumeImport", () => {
  it("reads bag, id, description and quantity from a pasted block", () => {
    const plan = planCostumeImport(
      sheet("1\t1A1\tPlain Bib - Yellow\t4", "7A\t1A3\tGold Outfit with Black and Gold Koti Full Set\t4"),
    );

    expect(plan.rows).toHaveLength(2);
    expect(plan.rows[0]).toEqual({ bag: "1", code: "1A1", name: "Plain Bib - Yellow", qty: 4 });
    expect(plan.bags).toBe(2);
    expect(plan.totalUnits).toBe(8);
  });

  it("drops the header row without being told which columns it has", () => {
    const plan = planCostumeImport(sheet("8D\t5A2\tDance/Drama Old Kedyia Style 2\t8"));
    expect(plan.rows).toHaveLength(1);
    expect(plan.rows[0]?.code).toBe("5A2");
  });

  it("SKIPS a row whose id is a spreadsheet error, and says which line", () => {
    // The single most common shape in the real sheet.
    const plan = planCostumeImport(
      sheet("1\t1A1\tPlain Bib - Yellow\t4", "\t#VALUE!\tDance/Drama Old Kedyia\t4", "\t#REF!\tKoti\t3"),
    );

    expect(plan.rows).toHaveLength(1);
    expect(plan.skipped).toHaveLength(2);
    expect(plan.skipped[0]?.lineNumber).toBe(3);
    expect(plan.skipped[0]?.reason).toMatch(/no costume ID/);
  });

  it("skips a costume that has no bag yet rather than inventing one", () => {
    const plan = planCostumeImport(sheet("\t1A9\tFloral Bib\t5"));
    expect(plan.rows).toHaveLength(0);
    expect(plan.skipped[0]?.reason).toMatch(/not in a bag yet/);
  });

  it("skips a row whose quantity is not a positive whole number", () => {
    const plan = planCostumeImport(
      sheet("1\t1A1\tPlain Bib\t\t", "2\t1A2\tPlain Bib\t0", "3\t1A3\tPlain Bib\tsome"),
    );
    expect(plan.rows).toHaveLength(0);
    expect(plan.skipped).toHaveLength(3);
  });

  it("allows one costume across several bags and totals its stock", () => {
    // 1A5 is in both 9A and 7B in the real sheet. Stock is the sum, because
    // inventory is counted on the item and a bag is only storage.
    const plan = planCostumeImport(
      sheet("9A\t1A5\tPeacock Koti\t5", "7B\t1A5\tPeacock Koti\t2"),
    );

    expect(plan.rows).toHaveLength(2);
    expect(plan.items).toBe(1);
    expect(plan.totalUnits).toBe(7);
    expect(plan.warnings.join(" ")).toMatch(/1A5 is held in 2 bags/);
  });

  it("keeps commas inside a description instead of splitting on them", () => {
    const plan = planCostumeImport(sheet("2A\t2B2\tLong Outfit, Pink, Classical\t6"));
    expect(plan.rows[0]?.name).toBe("Long Outfit, Pink, Classical");
  });

  it("takes the last quantity when the same bag lists a costume twice", () => {
    const plan = planCostumeImport(sheet("1\t1A1\tPlain Bib\t4", "1\t1A1\tPlain Bib\t6"));
    expect(plan.rows).toHaveLength(1);
    expect(plan.rows[0]?.qty).toBe(6);
    expect(plan.warnings.join(" ")).toMatch(/more than once/);
  });

  it("falls back to the id when a description is missing", () => {
    const plan = planCostumeImport(sheet("5A\t3C5\t\t8"));
    expect(plan.rows[0]?.name).toBe("3C5");
  });

  it("survives a paste that is mostly unusable", () => {
    /**
     * Proportions close to the real file. The point is that the good rows still
     * land: a partially-filled sheet must import what it can.
     */
    const rows = [
      "1\t1A1\tPlain Bib - Yellow\t4",
      ...Array.from({ length: 20 }, (_, i) => `\t#VALUE!\tSomething ${i}\t${i + 1}`),
      "8D\t5A2\tDance/Drama Old Kedyia Style 2\t8",
    ];
    const plan = planCostumeImport(sheet(...rows));

    expect(plan.rows).toHaveLength(2);
    expect(plan.skipped).toHaveLength(20);
    expect(plan.totalUnits).toBe(12);
  });
});
