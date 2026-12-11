import { describe, expect, it } from "vitest";

import {
  addDays,
  daysBetween,
  describeDueDate,
  endOfDayInParis,
  formatDay,
  fromDbDate,
  isValidIsoDate,
  startOfDayInParis,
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

describe("startOfDayInParis and endOfDayInParis", () => {
  it("starts the day at Paris midnight, not UTC midnight", () => {
    // Paris is UTC+2 in summer, so 5 September begins at 22:00 UTC on the 4th.
    expect(startOfDayInParis("2026-09-05").toISOString()).toBe(
      "2026-09-04T22:00:00.000Z",
    );
  });

  it("follows the offset into winter", () => {
    // UTC+1 in January, so midnight is 23:00 UTC the day before.
    expect(startOfDayInParis("2026-01-15").toISOString()).toBe(
      "2026-01-14T23:00:00.000Z",
    );
  });

  it("ends the day at the next midnight, exclusively", () => {
    expect(endOfDayInParis("2026-09-05").toISOString()).toBe(
      "2026-09-05T22:00:00.000Z",
    );
  });

  it("survives the spring DST change, when a day is 23 hours long", () => {
    // Clocks go forward on 29 March 2026.
    const start = startOfDayInParis("2026-03-29");
    const end = endOfDayInParis("2026-03-29");
    expect(start.toISOString()).toBe("2026-03-28T23:00:00.000Z");
    expect(end.toISOString()).toBe("2026-03-29T22:00:00.000Z");
    expect((end.getTime() - start.getTime()) / 3_600_000).toBe(23);
  });

  it("survives the autumn DST change, when a day is 25 hours long", () => {
    // Clocks go back on 25 October 2026.
    const start = startOfDayInParis("2026-10-25");
    const end = endOfDayInParis("2026-10-25");
    expect((end.getTime() - start.getTime()) / 3_600_000).toBe(25);
  });

  it("brackets an instant that is 'today' in Paris but yesterday in UTC", () => {
    /**
     * The bug this exists to prevent: at 22:30 UTC on 4 September it is already
     * 00:30 on the 5th in Paris. Something audited at that moment must count
     * towards the 5th — with a UTC or server-local boundary it counted towards
     * neither, and the desk read "nothing happened today".
     */
    const instant = new Date("2026-09-04T22:30:00Z");
    expect(today(instant)).toBe("2026-09-05");
    expect(instant >= startOfDayInParis("2026-09-05")).toBe(true);
    expect(instant < endOfDayInParis("2026-09-05")).toBe(true);
  });

  it("is not the same thing as toDbDate — that one is for `date` columns", () => {
    // Both take 'YYYY-MM-DD'; they must not be swapped for one another.
    expect(toDbDate("2026-09-05").toISOString()).toBe("2026-09-05T00:00:00.000Z");
    expect(startOfDayInParis("2026-09-05").toISOString()).not.toBe(
      toDbDate("2026-09-05").toISOString(),
    );
  });
});

describe("formatDay", () => {
  it("shows a day the British way", () => {
    expect(formatDay("2026-09-02")).toBe("Wed 2 Sept");
    expect(formatDay("2026-12-11")).toBe("Fri 11 Dec");
  });

  it("never moves the day, whatever the machine's time zone", () => {
    // A day, not a moment: the 1st must stay the 1st even where it is still
    // the 31st of the month before.
    const original = process.env.TZ;
    try {
      for (const zone of ["America/New_York", "Pacific/Kiritimati", "Europe/Paris"]) {
        process.env.TZ = zone;
        expect(formatDay("2027-01-01")).toBe("Fri 1 Jan");
      }
    } finally {
      process.env.TZ = original;
    }
  });
});
