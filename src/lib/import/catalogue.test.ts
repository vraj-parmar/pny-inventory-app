import { describe, expect, it } from "vitest";

import type { ItemType } from "@/generated/prisma/client";
import type { ExistingItem } from "@/lib/import/catalogue";
import { planCatalogueImport } from "@/lib/import/catalogue";
import { parseCsv } from "@/lib/import/csv";
import type { ParsedSheet } from "@/lib/import/sheet";
import { normaliseHeader } from "@/lib/import/sheet";

function sheet(csv: string): ParsedSheet {
  const matrix = parseCsv(csv);
  const headers = (matrix[0] ?? []).map((h) => h.trim());
  const keys = headers.map(normaliseHeader);
  return {
    headers,
    rows: matrix.slice(1).map((raw, index) => ({
      rowNumber: index + 2,
      cells: Object.fromEntries(keys.map((k, i) => [k, (raw[i] ?? "").trim()])),
    })),
  };
}

const NO_ITEMS = new Map<string, ExistingItem>();
const NO_SEQ: Record<ItemType, number> = { PROP: 0, COSTUME: 0 };

const item = (over: Partial<ExistingItem>): ExistingItem => ({
  id: "id",
  code: "P-001",
  type: "PROP",
  seq: 1,
  name: "Existing",
  category: null,
  totalQty: 10,
  origin: "LONDON",
  rack: null,
  rowLetter: null,
  box: null,
  committedQty: 0,
  ...over,
});

describe("planCatalogueImport — codes", () => {
  it("PRESERVES codes supplied in the file", () => {
    // The owner already knows each item's number even though nothing is
    // printed; renumbering would break every reference held outside the app.
    const plan = planCatalogueImport(
      sheet("Code,Name,TotalQty\nP-042,Dhol drum,8\nC-007,Turban,45"),
      NO_ITEMS,
      NO_SEQ,
    );
    expect(plan.rows.map((r) => r.code)).toEqual(["P-042", "C-007"]);
    expect(plan.rows.every((r) => !r.codeAssigned)).toBe(true);
  });

  it("normalises loose code formatting", () => {
    const plan = planCatalogueImport(
      sheet("Code,Name,TotalQty\np-7,Thing,1\nC 12,Other,1"),
      NO_ITEMS,
      NO_SEQ,
    );
    expect(plan.rows.map((r) => r.code)).toEqual(["P-007", "C-012"]);
  });

  it("assigns codes only when the file has none, continuing from the highest used", () => {
    const plan = planCatalogueImport(
      sheet("Type,Name,TotalQty\nProp,A,1\nCostume,B,2\nProp,C,3"),
      NO_ITEMS,
      { PROP: 7, COSTUME: 3 },
    );
    expect(plan.rows.map((r) => r.code)).toEqual(["P-008", "C-004", "P-009"]);
    expect(plan.rows.every((r) => r.codeAssigned)).toBe(true);
    expect(plan.warnings[0]).toMatch(/No Code column/);
  });

  it("rejects a code that contradicts the Type column", () => {
    // One of the two is a typo, and guessing puts the item in the wrong half.
    const plan = planCatalogueImport(
      sheet("Code,Type,Name,TotalQty\nP-001,Costume,Thing,1"),
      NO_ITEMS,
      NO_SEQ,
    );
    expect(plan.errors[0]?.message).toMatch(/must agree/);
  });

  it("rejects a malformed code", () => {
    const plan = planCatalogueImport(
      sheet("Code,Name,TotalQty\nX-001,Thing,1"),
      NO_ITEMS,
      NO_SEQ,
    );
    expect(plan.errors[0]?.message).toMatch(/not a valid item code/);
  });

  it("catches duplicate codes within one file", () => {
    const plan = planCatalogueImport(
      sheet("Code,Name,TotalQty\nP-001,A,1\nP-001,B,2"),
      NO_ITEMS,
      NO_SEQ,
    );
    expect(plan.errors[0]?.message).toMatch(/also appears on row 2/);
  });
});

describe("planCatalogueImport — quantities", () => {
  it("rejects a non-numeric or negative quantity", () => {
    const plan = planCatalogueImport(
      sheet("Code,Name,TotalQty\nP-001,A,many\nP-002,B,-3"),
      NO_ITEMS,
      NO_SEQ,
    );
    expect(plan.counts.error).toBe(2);
  });

  it("refuses to drop total below what is on loan, damaged or lost", () => {
    // Otherwise availability goes negative: stock exists that the app denies.
    const plan = planCatalogueImport(
      sheet("Code,Name,TotalQty\nP-001,A,3"),
      new Map([["P-001", item({ code: "P-001", totalQty: 10, committedQty: 6 })]]),
      NO_SEQ,
    );
    expect(plan.errors[0]?.message).toMatch(/cannot drop to 3.*6 are on loan/);
  });

  it("allows a reduction that stays at or above the committed amount", () => {
    const plan = planCatalogueImport(
      sheet("Code,Name,TotalQty\nP-001,Existing,6"),
      new Map([["P-001", item({ code: "P-001", totalQty: 10, committedQty: 6 })]]),
      NO_SEQ,
    );
    expect(plan.counts.update).toBe(1);
    expect(plan.rows[0]?.changes).toContain("quantity 10 → 6");
  });
});

describe("planCatalogueImport — idempotence and columns", () => {
  it("re-importing identical data changes nothing", () => {
    const csv = "Code,Name,TotalQty,Origin\nP-001,Existing,10,London";
    const plan = planCatalogueImport(
      sheet(csv),
      new Map([["P-001", item({ code: "P-001", name: "Existing", totalQty: 10 })]]),
      NO_SEQ,
    );
    expect(plan.counts).toMatchObject({ create: 0, update: 0, unchanged: 1, error: 0 });
  });

  it("accepts v1's column names", () => {
    // v1 used Aisle / Row / Box No. for location.
    const plan = planCatalogueImport(
      sheet("Item Code,Item Name,Qty,Aisle,Row,Box No.\nP-001,Diya,40,3,B,12"),
      NO_ITEMS,
      NO_SEQ,
    );
    expect(plan.rows[0]).toMatchObject({ rack: 3, rowLetter: "B", box: 12, totalQty: 40 });
  });

  it("recognises origin aliases and defaults loudly", () => {
    const plan = planCatalogueImport(
      sheet("Code,Name,TotalQty,Origin\nP-001,A,1,AMD\nP-002,B,1,RBV\nP-003,C,1,"),
      NO_ITEMS,
      NO_SEQ,
    );
    expect(plan.rows.map((r) => r.origin)).toEqual(["INDIA", "USA", "LONDON"]);
    expect(plan.rows[2]?.warnings[0]).toMatch(/defaulting to London/);
  });

  it("rejects an invalid row letter", () => {
    const plan = planCatalogueImport(
      sheet("Code,Name,TotalQty,Row\nP-001,A,1,AB"),
      NO_ITEMS,
      NO_SEQ,
    );
    expect(plan.errors[0]?.message).toMatch(/single letter/);
  });

  it("fails fast when it cannot tell props from costumes", () => {
    const plan = planCatalogueImport(sheet("Name,TotalQty\nThing,1"), NO_ITEMS, NO_SEQ);
    expect(plan.errors[0]?.message).toMatch(/either a "Code" column/);
  });
});
