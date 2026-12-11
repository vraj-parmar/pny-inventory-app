import { describe, expect, it } from "vitest";

import { genderFromMandal } from "@/lib/import/directory";

/**
 * Mandal → gender, and the ordering that keeps it honest.
 *
 * The directory export carries no gender column; gender is derived from the
 * mandal, and gender is what scopes which volunteer may serve whom. Getting it
 * wrong does not fail — it silently hands the wrong desk the wrong people.
 *
 * Two of these patterns are SUBSTRINGS of two others:
 *
 *   "sanyukta mahila" contains "sanyukta"
 *   "balika"          contains "bal"
 *
 * So in both pairs the ladies mandal must be tested first. These tests exist to
 * fail loudly if anyone ever reorders that list — the failure is otherwise
 * invisible until a scoped volunteer is refused someone they should see, or
 * shown someone they should not.
 */

describe("adult and youth mandals", () => {
  it("reads the ladies mandals", () => {
    expect(genderFromMandal("SANYUKTA MAHILA")).toBe("LADIES");
    expect(genderFromMandal("YUVATI")).toBe("LADIES");
    expect(genderFromMandal("KISHORI")).toBe("LADIES");
  });

  it("reads the gents mandals", () => {
    expect(genderFromMandal("SANYUKTA")).toBe("GENTS");
    expect(genderFromMandal("YUVAK")).toBe("GENTS");
    expect(genderFromMandal("KISHORE")).toBe("GENTS");
  });

  it("does not let SANYUKTA swallow SANYUKTA MAHILA", () => {
    // The original trap: every adult woman in the file, were the order wrong.
    expect(genderFromMandal("SANYUKTA MAHILA")).toBe("LADIES");
    expect(genderFromMandal("sanyukta mahila mandal")).toBe("LADIES");
  });
});

describe("children's mandals", () => {
  it("reads BAL as gents and BALIKA as ladies", () => {
    expect(genderFromMandal("BAL")).toBe("GENTS");
    expect(genderFromMandal("BALIKA")).toBe("LADIES");
  });

  it("does not let BAL swallow BALIKA", () => {
    /**
     * The trap this pair introduces. "balika" contains "bal", so a list with
     * the boys' pattern first classifies 3,307 girls as GENTS — and nothing
     * anywhere would report it.
     */
    expect(genderFromMandal("BALIKA")).toBe("LADIES");
    expect(genderFromMandal("balika")).toBe("LADIES");
    expect(genderFromMandal("Balika Mandal")).toBe("LADIES");
  });

  it("is case and whitespace insensitive, like the rest", () => {
    expect(genderFromMandal("  bal  ")).toBe("GENTS");
    expect(genderFromMandal("BaL")).toBe("GENTS");
  });
});

describe("anything it does not recognise", () => {
  it("returns null rather than guessing", () => {
    // A guess here is a silent mis-scoping; the importer turns null into a
    // row error, which is the correct loud failure.
    expect(genderFromMandal("")).toBeNull();
    expect(genderFromMandal("   ")).toBeNull();
    expect(genderFromMandal("SOMETHING ELSE")).toBeNull();
  });
});
