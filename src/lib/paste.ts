/**
 * Parsing a block pasted straight out of Google Sheets.
 *
 * Pure — no database, no framework. Sheets puts TAB between cells and a newline
 * between rows, which is the whole format. Commas are NOT separators here: item
 * descriptions contain them ("Gold Outfit with Black and Gold Koti, Full Set")
 * and splitting on them would quietly shear the name in half.
 *
 * The source sheets are live working documents. Most rows are half-filled and
 * the id column carries `#VALUE!` and `#REF!` formula errors, so a row that
 * cannot be read is SKIPPED AND COUNTED, never fatal. An importer that refuses
 * the whole paste because row 84 is blank is an importer nobody can use.
 */

export interface PasteRow {
  /** 1-based, counted over the raw paste so a reported number matches the sheet. */
  lineNumber: number;
  cells: string[];
}

export interface SkippedRow {
  lineNumber: number;
  reason: string;
}

/** Spreadsheet error literals that mean "this cell is not filled in yet". */
const FORMULA_ERRORS = /^#(VALUE|REF|N\/A|NAME|DIV\/0|NULL|NUM)[!?]?$/i;

export function isBlank(value: string | undefined): boolean {
  if (value === undefined) return true;
  const trimmed = value.trim();
  return trimmed === "" || FORMULA_ERRORS.test(trimmed);
}

/** Splits a pasted block into rows, dropping a header row if it looks like one. */
export function parsePaste(input: string, expectedHeaders: string[] = []): PasteRow[] {
  const rows = input
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line, index) => ({ lineNumber: index + 1, cells: line.split("\t").map((c) => c.trim()) }))
    .filter((row) => row.cells.some((c) => c !== ""));

  const first = rows[0];
  if (first && expectedHeaders.length > 0) {
    const normalised = first.cells.map((c) => c.toLowerCase().replace(/[^a-z0-9]/g, ""));
    const looksLikeHeader = expectedHeaders.some((h) =>
      normalised.includes(h.toLowerCase().replace(/[^a-z0-9]/g, "")),
    );
    if (looksLikeHeader) return rows.slice(1);
  }
  return rows;
}

/** A positive integer, or null. Sheets exports stray spaces and thousands separators. */
export function parseQty(value: string | undefined): number | null {
  if (isBlank(value)) return null;
  const cleaned = (value ?? "").replace(/[,\s]/g, "");
  if (!/^\d+$/.test(cleaned)) return null;
  const n = Number.parseInt(cleaned, 10);
  return n > 0 ? n : null;
}
