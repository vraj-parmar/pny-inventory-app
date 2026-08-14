import { describe, expect, it } from "vitest";

import { normaliseHeader, stringifyCell } from "@/lib/import/sheet";

describe("normaliseHeader", () => {
  it("collapses the ways one header gets written", () => {
    for (const h of ["First Name", "first_name", "FIRSTNAME", "First-Name"]) {
      expect(normaliseHeader(h), h).toBe("firstname");
    }
    expect(normaliseHeader("Box No.")).toBe("boxno");
    expect(normaliseHeader("Rack No.")).toBe("rackno");
  });
});

describe("stringifyCell", () => {
  it("reads plain values", () => {
    expect(stringifyCell("  hello ")).toBe("hello");
    expect(stringifyCell(42)).toBe("42");
    expect(stringifyCell(null)).toBe("");
    expect(stringifyCell(undefined)).toBe("");
  });

  it("reads a date as a plain calendar date", () => {
    expect(stringifyCell(new Date("2026-08-25T00:00:00Z"))).toBe("2026-08-25");
  });

  it("reads a formula's cached result", () => {
    expect(stringifyCell({ formula: "A1&B1", result: "AMD - LDN" })).toBe("AMD - LDN");
  });

  it("reads rich text", () => {
    expect(
      stringifyCell({ richText: [{ text: "AMD" }, { text: " - LDN" }] }),
    ).toBe("AMD - LDN");
  });

  it("returns EMPTY for a formula whose result never evaluated", () => {
    /**
     * The bug this exists for: Google Sheets exports formulas as
     * { formula, result }, and an IMPORTRANGE that never evaluated has no
     * result. A String() fallback yields "[object Object]" — text that looks
     * like a real value. It grouped 13 items into a phantom container named
     * "[object Object] · departs 2026-08-25" before this was caught.
     */
    expect(stringifyCell({ formula: 'IFERROR(IMPORTRANGE("..."))' })).toBe("");
    expect(stringifyCell({ formula: "X", result: undefined })).toBe("");
  });

  it("returns EMPTY for a formula error rather than the error object", () => {
    expect(stringifyCell({ formula: "1/0", error: "#DIV/0!" })).toBe("");
  });

  it("never returns the string [object Object]", () => {
    for (const value of [{}, { foo: "bar" }, { formula: "X" }, Object.create(null)]) {
      expect(stringifyCell(value)).not.toContain("[object");
    }
  });
});
