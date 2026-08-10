import { describe, expect, it } from "vitest";

import {
  addDays,
  daysBetween,
  describeDueDate,
  fromDbDate,
  isValidIsoDate,
  toDbDate,
  today,
} from "@/lib/dates";

describe("today", () => {
  it("uses the event timezone, not the machine's", () => {
    // 23:30 UTC on 1 September is already 2 September in Paris (UTC+2 in summer).
    // A browser-derived "today" would disagree with the desk next to it.
    expect(today(new Date("2026-09-01T23:30:00Z"))).toBe("2026-09-02");
  });

  it("agrees with UTC in the middle of the day", () => {
    expect(today(new Date("2026-09-01T12:00:00Z"))).toBe("2026-09-01");
  });

  it("handles the winter offset too", () => {
    // UTC+1 in December: 23:30 UTC is 00:30 the next day in Paris.
    expect(today(new Date("2026-12-01T23:30:00Z"))).toBe("2026-12-02");
    expect(today(new Date("2026-12-01T22:30:00Z"))).toBe("2026-12-01");
  });
});

describe("addDays", () => {
  it("adds and subtracts", () => {
    expect(addDays("2026-09-01", 1)).toBe("2026-09-02");
    expect(addDays("2026-09-01", -1)).toBe("2026-08-31");
    expect(addDays("2026-09-01", 0)).toBe("2026-09-01");
  });

  it("crosses month and year boundaries", () => {
    expect(addDays("2026-08-31", 1)).toBe("2026-09-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("is unaffected by the DST changeover", () => {
    // Europe/Paris shifts on 25 October 2026. Bare-date arithmetic must not
    // gain or lose a day across it.
    expect(addDays("2026-10-24", 1)).toBe("2026-10-25");
    expect(addDays("2026-10-25", 1)).toBe("2026-10-26");
  });

  it("handles a leap day", () => {
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2028-02-29", 1)).toBe("2028-03-01");
  });
});

describe("database round-trip", () => {
  it("survives the trip to a date column and back", () => {
    for (const date of ["2026-09-01", "2026-12-31", "2028-02-29"]) {
      expect(fromDbDate(toDbDate(date))).toBe(date);
    }
  });
});

describe("isValidIsoDate", () => {
  it("accepts real dates", () => {
    expect(isValidIsoDate("2026-09-01")).toBe(true);
  });

  it("rejects malformed or impossible ones", () => {
    for (const value of ["", "2026-9-1", "01/09/2026", "2026-13-01", "2026-02-30"]) {
      expect(isValidIsoDate(value), value).toBe(false);
    }
  });
});

describe("daysBetween and describeDueDate", () => {
  it("counts days in the right direction", () => {
    expect(daysBetween("2026-09-01", "2026-09-04")).toBe(3);
    expect(daysBetween("2026-09-04", "2026-09-01")).toBe(-3);
  });

  it("describes a due date relative to today", () => {
    const now = "2026-09-04";
    expect(describeDueDate("2026-09-04", now)).toBe("Due today");
    expect(describeDueDate("2026-09-05", now)).toBe("Due tomorrow");
    expect(describeDueDate("2026-09-07", now)).toBe("Due in 3 days");
    expect(describeDueDate("2026-09-03", now)).toBe("Overdue by 1 day");
    expect(describeDueDate("2026-09-01", now)).toBe("Overdue by 3 days");
  });
});
