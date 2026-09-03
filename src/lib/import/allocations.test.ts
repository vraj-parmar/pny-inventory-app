import { describe, expect, it } from "vitest";

import { planBoxAllocations, planCostumeAllocations } from "@/lib/import/allocations";

/**
 * The planners are pure, so these are the cheap tests that matter most: they
 * pin what the tool does with a HALF-FINISHED sheet, which is the only kind
 * anybody will paste.
 */

const tsv = (...rows: string[][]) => rows.map((r) => r.join("\t")).join("\n");

describe("box allocations", () => {
  it("folds a box's rows into one box with its contents", () => {
    const plan = planBoxAllocations(
      tsv(
        ["Procession Day", "12", "99026", "Drum Group", "P-001", "4"],
        ["Procession Day", "12", "99026", "Drum Group", "P-002", "2"],
        ["Procession Day", "20", "99099", "Flag Bearers", "P-003", "6"],
      ),
    );

    expect(plan.boxes).toBe(2);
    expect(plan.rows).toHaveLength(3);
    expect(plan.totalUnits).toBe(12);
    expect(plan.skipped).toHaveLength(0);
  });

  it("skips what is not ready and says why, without refusing the paste", () => {
    const plan = planBoxAllocations(
      tsv(
        ["Procession Day", "12", "99026", "Drum Group", "P-001", "4"],
        ["Procession Day", "13", "", "Unassigned", "P-002", "1"],
        ["", "14", "99026", "", "P-003", "1"],
        ["Procession Day", "", "99026", "", "P-004", "1"],
        ["Procession Day", "15", "99026", "", "", "1"],
        ["Procession Day", "16", "99026", "", "P-005", "#VALUE!"],
      ),
    );

    // The one good row still lands. A sheet where most rows are unfinished is
    // the normal case, not an error.
    expect(plan.rows).toHaveLength(1);
    expect(plan.skipped).toHaveLength(5);
    expect(plan.skipped.map((s) => s.reason).join(" ")).toMatch(/no lead SID/);
    expect(plan.skipped.map((s) => s.reason).join(" ")).toMatch(/no event/);
    expect(plan.skipped.map((s) => s.reason).join(" ")).toMatch(/no box number/);
    expect(plan.skipped.map((s) => s.reason).join(" ")).toMatch(/no item code/);
    expect(plan.skipped.map((s) => s.reason).join(" ")).toMatch(/not a positive whole number/);
  });

  it("a repeated item replaces rather than doubles, and says so", () => {
    const plan = planBoxAllocations(
      tsv(
        ["Procession Day", "12", "99026", "A", "P-001", "4"],
        ["Procession Day", "12", "99026", "A", "P-001", "6"],
      ),
    );

    expect(plan.rows).toHaveLength(1);
    expect(plan.rows[0]?.qty).toBe(6);
    expect(plan.totalUnits).toBe(6);
    expect(plan.warnings[0]).toMatch(/more than once/);
  });

  it("the FIRST row naming a box owns it, so a blank column cannot reassign it", () => {
    const plan = planBoxAllocations(
      tsv(
        ["Procession Day", "12", "99026", "Drum Group", "P-001", "1"],
        ["Procession Day", "12", "99999", "Drum Group", "P-002", "1"],
      ),
    );

    expect(plan.rows.every((r) => r.leadSid === "99026")).toBe(true);
    expect(plan.warnings[0]).toMatch(/99026.*99999|99999.*99026/);
  });

  it("keeps values that contain spaces intact", () => {
    // The key is NUL-joined precisely so these survive. A space-joined key
    // could not be taken apart again.
    const plan = planBoxAllocations(
      tsv(["Parade Day", "16 B", "99026", "Front Row Dancers", "P 001", "3"]),
    );

    expect(plan.rows[0]).toMatchObject({
      event: "Parade Day",
      boxLabel: "16 B",
      groupName: "Front Row Dancers",
      code: "P 001",
      qty: 3,
    });
  });

  it("treats a header row as a header, not as data", () => {
    const plan = planBoxAllocations(
      tsv(
        ["Event", "Box", "SID", "Group", "Code", "Qty"],
        ["Procession Day", "12", "99026", "A", "P-001", "1"],
      ),
    );
    expect(plan.rows).toHaveLength(1);
  });
});

describe("costume allocations", () => {
  it("reads one costume per person", () => {
    const plan = planCostumeAllocations(
      tsv(
        ["Procession Day", "99026", "1A1"],
        ["Procession Day", "99027", "1A3"],
      ),
    );

    expect(plan.people).toBe(2);
    expect(plan.skipped).toHaveLength(0);
  });

  it("keeps BOTH pieces when one person is given two costumes for a day", () => {
    /**
     * This used to keep whichever line came last and warn "one costume each".
     * That read correctly while a person wore one garment — and it would have
     * thrown away 46 of the 423 Parade Day rows, because 41 of those women
     * wear an OUTFIT: a costume plus its jewellery, sometimes plus a
     * headpiece, each a separate catalogue item in its own bag. The loss would
     * have surfaced on the morning, as somebody was handed a sari and no
     * jewellery.
     */
    const plan = planCostumeAllocations(
      tsv(
        ["Procession Day", "99026", "1A1"],
        ["Procession Day", "99026", "1A5"],
      ),
    );

    expect(plan.rows).toHaveLength(2);
    expect(plan.rows.map((r) => r.code).sort()).toEqual(["1A1", "1A5"]);
    expect(plan.warnings).toHaveLength(0);
  });

  it("still collapses an exact duplicate line, so a re-paste is a no-op", () => {
    const plan = planCostumeAllocations(
      tsv(
        ["Procession Day", "99026", "1A1"],
        ["Procession Day", "99026", "1A1"],
      ),
    );

    expect(plan.rows).toHaveLength(1);
    expect(plan.rows[0]?.code).toBe("1A1");
  });

  it("allows the same person a costume on each of two days", () => {
    const plan = planCostumeAllocations(
      tsv(
        ["Procession Day", "99026", "1A1"],
        ["Parade Day", "99026", "1A5"],
      ),
    );
    expect(plan.rows).toHaveLength(2);
  });

  it("skips unfinished rows with a reason", () => {
    const plan = planCostumeAllocations(
      tsv(["Procession Day", "", "1A1"], ["", "99026", "1A1"], ["Procession Day", "99027", ""]),
    );

    expect(plan.rows).toHaveLength(0);
    expect(plan.skipped).toHaveLength(3);
  });
});
