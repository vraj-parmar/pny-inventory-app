/**
 * Storage location: rack (number) · row (letter) · box (number).
 *
 * D10 — location is THREE COLUMNS and the display string is composed here,
 * never stored. v1 read a spreadsheet concatenation formula that went stale
 * after a column rename and confidently displayed wrong locations for 76 rows.
 * Composing in code means a missing part can only ever shorten the string; it
 * can never lie.
 */

export interface LocationParts {
  rack: number | null;
  rowLetter: string | null;
  box: number | null;
}

/** Shown wherever a location is missing. Never an empty "Rack · Row ·" skeleton. */
export const NO_LOCATION = "Location not set";

/**
 * `Rack 3 · Row B · Box 12`, omitting blank parts.
 *
 * Returns null when nothing is set, so callers must decide how to present that
 * rather than silently rendering an empty string.
 */
export function composeLocation(parts: LocationParts): string | null {
  const segments: string[] = [];

  if (parts.rack !== null) segments.push(`Rack ${parts.rack}`);
  if (parts.rowLetter) segments.push(`Row ${parts.rowLetter.toUpperCase()}`);
  if (parts.box !== null) segments.push(`Box ${parts.box}`);

  return segments.length > 0 ? segments.join(" · ") : null;
}

/** Display form, falling back to the "not set" wording. */
export function formatLocation(parts: LocationParts): string {
  return composeLocation(parts) ?? NO_LOCATION;
}

/** True when any part is missing — the item cannot be reliably found. */
export function isLocationIncomplete(parts: LocationParts): boolean {
  return parts.rack === null || !parts.rowLetter || parts.box === null;
}

/**
 * Walking order: rack, then row, then box.
 *
 * Every location-ordered list in the app uses this — pick-lists, drop-off
 * lists, the EoD queue, the group packing view. It is a route through the tent,
 * not a sort key, which is why items with no location sort LAST: sending a
 * volunteer to an unknown location first would stall the whole walk.
 */
export function compareLocation(a: LocationParts, b: LocationParts): number {
  const rack = compareNullable(a.rack, b.rack);
  if (rack !== 0) return rack;

  const row = compareNullable(
    a.rowLetter?.toUpperCase() ?? null,
    b.rowLetter?.toUpperCase() ?? null,
  );
  if (row !== 0) return row;

  return compareNullable(a.box, b.box);
}

/** Nulls sort last, so unlocated items fall to the end of a walking list. */
function compareNullable<T extends number | string>(
  a: T | null,
  b: T | null,
): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Normalises a typed row letter. Returns null when blank, undefined when invalid. */
export function parseRowLetter(input: string): string | null | undefined {
  const trimmed = input.trim().toUpperCase();
  if (trimmed === "") return null;
  return /^[A-Z]$/.test(trimmed) ? trimmed : undefined;
}
