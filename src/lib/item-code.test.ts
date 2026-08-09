import { describe, expect, it } from "vitest";

import { formatItemCode, looksLikeItemCode, parseItemCode } from "@/lib/item-code";

describe("formatItemCode", () => {
  it("pads to three digits", () => {
    expect(formatItemCode("PROP", 1)).toBe("P-001");
    expect(formatItemCode("COSTUME", 14)).toBe("C-014");
  });

  it("grows beyond three digits rather than truncating", () => {
    expect(formatItemCode("PROP", 1234)).toBe("P-1234");
  });

  it("rejects a negative or fractional sequence", () => {
    expect(() => formatItemCode("PROP", -1)).toThrow();
    expect(() => formatItemCode("PROP", 1.5)).toThrow();
  });
});

describe("parseItemCode", () => {
  it("parses the canonical form", () => {
    expect(parseItemCode("P-007")).toEqual({ type: "PROP", seq: 7 });
    expect(parseItemCode("C-014")).toEqual({ type: "COSTUME", seq: 14 });
  });

  it("is lenient about case, spacing and padding — it is typed at a busy desk", () => {
    expect(parseItemCode("p-7")).toEqual({ type: "PROP", seq: 7 });
    expect(parseItemCode("  C7  ")).toEqual({ type: "COSTUME", seq: 7 });
    expect(parseItemCode("P - 007")).toEqual({ type: "PROP", seq: 7 });
  });

  it("is strict about the prefix — a wrong prefix is a different item", () => {
    expect(parseItemCode("X-007")).toBeNull();
    expect(parseItemCode("007")).toBeNull();
  });

  it("rejects things that are not codes", () => {
    expect(parseItemCode("")).toBeNull();
    expect(parseItemCode("dhoti")).toBeNull();
    expect(parseItemCode("P-")).toBeNull();
  });

  it("round-trips with formatItemCode", () => {
    for (const seq of [0, 1, 7, 99, 100, 999, 1000]) {
      for (const type of ["PROP", "COSTUME"] as const) {
        expect(parseItemCode(formatItemCode(type, seq))).toEqual({ type, seq });
      }
    }
  });
});

describe("looksLikeItemCode", () => {
  it("distinguishes a code from a name in the search box", () => {
    expect(looksLikeItemCode("C-014")).toBe(true);
    expect(looksLikeItemCode("chaniya choli")).toBe(false);
  });
});
