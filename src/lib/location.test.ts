import { describe, expect, it } from "vitest";

import {
  NO_LOCATION,
  compareLocation,
  composeLocation,
  formatLocation,
  isLocationIncomplete,
  parseRowLetter,
} from "@/lib/location";

const at = (rack: number | null, rowLetter: string | null, box: number | null) => ({
  rack,
  rowLetter,
  box,
});

describe("composeLocation", () => {
  it("composes all three parts", () => {
    expect(composeLocation(at(3, "B", 12))).toBe("Rack 3 · Row B · Box 12");
  });

  it("omits blank parts rather than rendering an empty skeleton", () => {
    // The v1 failure this guards against: a stale concatenation formula emitted
    // "Container · Rack · Sec" for rows that had no location at all.
    expect(composeLocation(at(3, null, null))).toBe("Rack 3");
    expect(composeLocation(at(null, "B", null))).toBe("Row B");
    expect(composeLocation(at(3, null, 12))).toBe("Rack 3 · Box 12");
  });

  it("returns null when nothing is set, forcing the caller to decide", () => {
    expect(composeLocation(at(null, null, null))).toBeNull();
    expect(formatLocation(at(null, null, null))).toBe(NO_LOCATION);
  });

  it("normalises row letter case", () => {
    expect(composeLocation(at(1, "b", 2))).toBe("Rack 1 · Row B · Box 2");
  });

  it("treats rack 0 as a real value, not as absent", () => {
    expect(composeLocation(at(0, null, 0))).toBe("Rack 0 · Box 0");
  });
});

describe("isLocationIncomplete", () => {
  it("is complete only when all three parts are present", () => {
    expect(isLocationIncomplete(at(1, "A", 1))).toBe(false);
    expect(isLocationIncomplete(at(1, "A", null))).toBe(true);
    expect(isLocationIncomplete(at(null, null, null))).toBe(true);
    expect(isLocationIncomplete(at(1, "", 1))).toBe(true);
  });
});

describe("compareLocation — walking order", () => {
  it("sorts by rack, then row, then box", () => {
    const unsorted = [at(2, "A", 1), at(1, "B", 5), at(1, "A", 9), at(1, "A", 2)];
    expect(unsorted.sort(compareLocation)).toEqual([
      at(1, "A", 2),
      at(1, "A", 9),
      at(1, "B", 5),
      at(2, "A", 1),
    ]);
  });

  it("sorts unlocated items LAST", () => {
    // Sending someone to an unknown location first would stall the walk.
    const unsorted = [at(null, null, null), at(2, "A", 1), at(1, "A", 1)];
    expect(unsorted.sort(compareLocation)).toEqual([
      at(1, "A", 1),
      at(2, "A", 1),
      at(null, null, null),
    ]);
  });

  it("sorts a missing box after a present one within the same row", () => {
    const unsorted = [at(1, "A", null), at(1, "A", 3)];
    expect(unsorted.sort(compareLocation)).toEqual([at(1, "A", 3), at(1, "A", null)]);
  });

  it("orders racks numerically, not as strings", () => {
    // "10" < "9" as strings — the classic natural-sort trap.
    const unsorted = [at(10, "A", 1), at(9, "A", 1)];
    expect(unsorted.sort(compareLocation)).toEqual([at(9, "A", 1), at(10, "A", 1)]);
  });
});

describe("parseRowLetter", () => {
  it("accepts a single letter, any case", () => {
    expect(parseRowLetter("b")).toBe("B");
    expect(parseRowLetter(" C ")).toBe("C");
  });

  it("treats blank as cleared", () => {
    expect(parseRowLetter("")).toBeNull();
    expect(parseRowLetter("   ")).toBeNull();
  });

  it("rejects anything that is not a single letter", () => {
    expect(parseRowLetter("AB")).toBeUndefined();
    expect(parseRowLetter("3")).toBeUndefined();
  });
});
