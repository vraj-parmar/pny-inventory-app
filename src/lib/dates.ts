/**
 * Dates, always in the event's timezone (NFR-12, docs/16-architecture.md).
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

/** "Due today", "Overdue by 3 days", "Due in 2 days". */
export function describeDueDate(due: IsoDate, todayDate: IsoDate): string {
  const delta = daysBetween(todayDate, due);
  if (delta === 0) return "Due today";
  if (delta === 1) return "Due tomorrow";
  if (delta > 1) return `Due in ${delta} days`;
  if (delta === -1) return "Overdue by 1 day";
  return `Overdue by ${Math.abs(delta)} days`;
}
