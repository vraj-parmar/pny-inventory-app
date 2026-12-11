/**
 * Dates, always in the event's timezone (NFR-12, docs/spec/16-architecture.md).
 *
 * "Today" is computed ONCE PER REQUEST on the server and passed down. Never
 * from the browser: two volunteers standing together, one with a phone set to
 * London and one to Paris, must see the same overdue list. Around midnight
 * Paris time a browser-derived "today" differs by a whole day.
 *
 * Expected return dates are calendar dates, not instants. They are stored as
 * `date` and compared as `YYYY-MM-DD` strings, which sorts correctly and has no
 * timezone attached to go wrong.
 */

export const EVENT_TIMEZONE = process.env["EVENT_TIMEZONE"] ?? "Europe/Paris";

/** `YYYY-MM-DD`. Unambiguous, sortable, and what the database `date` holds. */
export type IsoDate = string;

const ISO_DATE = new Intl.DateTimeFormat("en-CA", {
  timeZone: EVENT_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Today in the event's timezone. Compute once per request. */
export function today(now: Date = new Date()): IsoDate {
  // en-CA formats as YYYY-MM-DD, which is exactly the shape we want.
  return ISO_DATE.format(now);
}

export function addDays(date: IsoDate, days: number): IsoDate {
  const [y, m, d] = date.split("-").map(Number);
  // UTC arithmetic on a bare calendar date: no timezone means no DST surprises.
  const shifted = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + days));
  return shifted.toISOString().slice(0, 10);
}

/** Parses `YYYY-MM-DD` into the Date a `date` column expects (UTC midnight). */
export function toDbDate(date: IsoDate): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

/** Renders a `date` column back to `YYYY-MM-DD`. */
export function fromDbDate(value: Date): IsoDate {
  return value.toISOString().slice(0, 10);
}

/**
 * Day boundaries as INSTANTS, for comparing against a `timestamptz`.
 *
 * `toDbDate` above is for `date` columns and deliberately returns UTC midnight,
 * because that is what a `date` round-trips as. Do not reach for it here: a
 * `timestamptz` records the moment something happened, and "today" for an
 * instant starts at midnight *in Paris*, which is 22:00 or 23:00 UTC the day
 * before depending on the season.
 *
 * Writing `new Date(\`${date}T00:00:00\`)` — no offset — parses in whatever zone
 * the server happens to be in. That is UTC on Vercel and something else on a
 * developer's laptop, and neither is Paris. The visible symptom is that for the
 * first hour or two of each Paris day, anything counted "today" reads as zero.
 */
const ZONE_PARTS = new Intl.DateTimeFormat("en-CA", {
  timeZone: EVENT_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

/** How far ahead of UTC the event timezone is, at a given instant. */
function zoneOffsetMs(instant: Date): number {
  const parts = ZONE_PARTS.formatToParts(instant);
  const part = (type: string): number =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);

  const wallClock = Date.UTC(
    part("year"),
    part("month") - 1,
    part("day"),
    // Some ICU versions render midnight as hour 24 under hour12:false.
    part("hour") % 24,
    part("minute"),
    part("second"),
  );

  // Compare like with like: the formatter has no milliseconds to give.
  return wallClock - Math.floor(instant.getTime() / 1000) * 1000;
}

/**
 * The instant a Paris day begins. Use as an inclusive `gte` bound.
 *
 * Resolved twice because the offset depends on the instant we are still
 * deriving: the first pass gets within a day, the second lands correctly even
 * when a DST change falls in between.
 */
export function startOfDayInParis(date: IsoDate): Date {
  const asIfUtc = Date.parse(`${date}T00:00:00.000Z`);
  const firstPass = asIfUtc - zoneOffsetMs(new Date(asIfUtc));
  return new Date(asIfUtc - zoneOffsetMs(new Date(firstPass)));
}

/**
 * The instant the day AFTER `date` begins. Use as an exclusive `lt` bound.
 *
 * An exclusive next-midnight, not a `23:59:59.999` inclusive one: the latter
 * silently drops anything landing in the final millisecond of the day, and
 * "the range ends at almost-midnight" is a rule the next reader has to
 * rediscover.
 */
export function endOfDayInParis(date: IsoDate): Date {
  return startOfDayInParis(addDays(date, 1));
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** Negative when `date` is in the past — i.e. overdue by that many days. */
export function daysBetween(from: IsoDate, to: IsoDate): number {
  const a = Date.parse(`${from}T00:00:00.000Z`);
  const b = Date.parse(`${to}T00:00:00.000Z`);
  return Math.round((b - a) / 86_400_000);
}

const DAY_FOR_PEOPLE = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  // A DAY, not a moment: parsed as UTC midnight below and printed in UTC, so
  // it cannot slip to the day before in any time zone, and the server and the
  // browser print the same text.
  timeZone: "UTC",
});

/**
 * A day as a person reads it: "Wed 2 Sept". For screens only; exports keep
 * ISO, which sorts and which every spreadsheet understands.
 */
export function formatDay(date: IsoDate): string {
  return DAY_FOR_PEOPLE.format(new Date(`${date}T00:00:00.000Z`));
}

/** "Due today", "Overdue by 3 days", "Due in 2 days". */
export function describeDueDate(due: IsoDate, todayDate: IsoDate): string {
  const delta = daysBetween(todayDate, due);
  if (delta === 0) return "Due today";
  if (delta === 1) return "Due tomorrow";
  if (delta > 1) return `Due in ${delta} days`;
  if (delta === -1) return "Overdue by 1 day";
  return `Overdue by ${Math.abs(delta)} days`;
}
