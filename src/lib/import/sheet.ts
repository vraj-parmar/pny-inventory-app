import { detectDelimiter, parseCsv } from "@/lib/import/csv";
import { ServiceError } from "@/lib/errors";

/**
 * Reads a CSV or XLSX upload into rows keyed by normalised header.
 *
 * Headers are matched on TEXT, not position (docs/spec/18-operations-runbook.md), so
 * column order does not matter and extra columns are ignored. v1 hard-coded
 * column letters and they drifted twice; matching on text means a reordered
 * export still imports.
 */

const MAX_BYTES = 25 * 1024 * 1024;

export interface SheetRow {
  /** 1-based row number AS SEEN IN EXCEL, so error messages are actionable. */
  rowNumber: number;
  cells: Record<string, string>;
}

export interface ParsedSheet {
  headers: string[];
  rows: SheetRow[];
  /** Which tab this came from, so the preview can say so. */
  sheetName?: string;
}

/**
 * `First Name`, `first_name` and `FIRSTNAME` all normalise to `firstname`.
 * Anything non-alphanumeric is dropped, which also removes the stray
 * non-breaking spaces that Google Sheets exports sometimes carry.
 */
export function normaliseHeader(header: string): string {
  return header
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

/** First matching alias, or "" — callers decide whether blank is an error. */
export function cell(row: SheetRow, ...aliases: string[]): string {
  for (const alias of aliases) {
    const value = row.cells[normaliseHeader(alias)];
    if (value !== undefined && value !== "") return value;
  }
  return "";
}

export function hasColumn(sheet: ParsedSheet, ...aliases: string[]): boolean {
  const normalised = sheet.headers.map(normaliseHeader);
  return aliases.some((alias) => normalised.includes(normaliseHeader(alias)));
}

/**
 * Finds the header row.
 *
 * Real exports put a title, a note, or a merged banner above the headers — the
 * inventory sheet this was built against has its headers on row 3. Rather than
 * demand the file be reshaped, score the first few rows against the columns we
 * are actually looking for and take the best.
 */
function findHeaderRow(matrix: string[][], wanted: string[]): number {
  const targets = new Set(wanted.map(normaliseHeader));
  let best = 0;
  let bestScore = -1;

  for (let i = 0; i < Math.min(matrix.length, 15); i++) {
    const row = matrix[i] ?? [];
    const filled = row.filter((c) => c.trim() !== "").length;
    if (filled < 2) continue;
    const hits = row.filter((c) => targets.has(normaliseHeader(c))).length;
    // Matching a wanted header is worth far more than merely being wide.
    const score = hits * 10 + filled;
    if (hits > 0 && score > bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

function toSheet(matrix: string[][], headerIndex = 0): ParsedSheet {
  const headerRow = matrix[headerIndex];
  if (!headerRow || headerRow.every((h) => h.trim() === "")) {
    throw new ServiceError(
      "VALIDATION_FAILED",
      "Could not find a row of column headers in that file.",
    );
  }

  const headers = headerRow.map((h) => h.trim());
  const keys = headers.map(normaliseHeader);

  const duplicates = keys.filter((key, index) => key !== "" && keys.indexOf(key) !== index);
  if (duplicates.length > 0) {
    throw new ServiceError(
      "VALIDATION_FAILED",
      `Duplicate column headers: ${[...new Set(duplicates)].join(", ")}. Each column must be named once.`,
    );
  }

  const rows: SheetRow[] = [];

  matrix.slice(headerIndex + 1).forEach((raw, index) => {
    // Excel-true: header is at headerIndex (0-based), data starts after it.
    const rowNumber = headerIndex + index + 2;
    if (raw.every((value) => value.trim() === "")) return;

    const cells: Record<string, string> = {};
    keys.forEach((key, columnIndex) => {
      if (key === "") return;
      cells[key] = (raw[columnIndex] ?? "").trim();
    });

    rows.push({ rowNumber, cells });
  });

  return { headers, rows };
}

/** Excel cells can be numbers, dates or formula results — coerce to text. */
export function stringifyCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) return value.toISOString().slice(0, 10);

  if (typeof value === "object") {
    const candidate = value as {
      text?: unknown;
      result?: unknown;
      richText?: unknown;
      hyperlink?: unknown;
      error?: unknown;
    };
    if (typeof candidate.text === "string") return candidate.text.trim();
    if (Array.isArray(candidate.richText)) {
      /**
       * Join the RAW parts, then trim once. Trimming each part first eats the
       * spaces at the boundaries: "AMD" + " - LDN" became "AMD- LDN", which is
       * a different transport route and would have split one container in two.
       */
      return candidate.richText
        .map((part) => {
          const text = (part as { text?: unknown }).text;
          return typeof text === "string" ? text : "";
        })
        .join("")
        .trim();
    }
    if (candidate.result !== undefined && candidate.error === undefined) {
      return stringifyCell(candidate.result);
    }
    if (typeof candidate.hyperlink === "string") return candidate.hyperlink.trim();

    /**
     * An object we cannot read is EMPTY, never its JS stringification.
     *
     * Google Sheets exports formulas as { formula, result }, and when the
     * cached result is missing — an IMPORTRANGE that never evaluated, say —
     * falling back to String(value) yields the literal text "[object Object]".
     * That is not a blank cell, it is a plausible-looking value: it grouped 13
     * items into a phantom "[object Object]" container before this was caught.
     */
    return "";
  }

  return String(value).trim();
}

/**
 * Columns that identify each kind of import, used to pick the right worksheet
 * and the right header row. These are IDENTIFIERS, not the full alias list —
 * the planners still do their own column matching.
 */
export const SHEET_SIGNATURES = {
  directory: ["SID", "SId", "member ID", "FirstName", "First Name", "Surname", "LastName"],
  /**
   * Deliberately weighted towards columns a CATALOGUE has and a transaction
   * log does not. "Item ID" and "Qty" alone matched a Web Submissions tab just
   * as well as the Inventory tab and it won on sheet order.
   */
  catalogue: [
    "Item ID", "ItemCode", "Item Code", "Code",
    "Item Name", "Name",
    "Total Qty", "TotalQty",
    "Category", "Description",
    "Rack No.", "Rack", "Aisle", "Box No.", "Box", "Row",
    "Transport Route", "Origin",
  ],
} as const;

export type ImportKind = keyof typeof SHEET_SIGNATURES;

async function parseXlsx(buffer: ArrayBuffer, kind: ImportKind): Promise<ParsedSheet> {
  // Imported lazily: exceljs is large and only ever needed on an import request.
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);

  if (workbook.worksheets.length === 0) {
    throw new ServiceError("VALIDATION_FAILED", "The spreadsheet has no sheets.");
  }

  const wanted = [...SHEET_SIGNATURES[kind]];

  /**
   * Pick the worksheet whose header row best matches what we are importing.
   *
   * Real workbooks are working documents: this one carries nine tabs including
   * a dashboard, a read-me and two archived response logs. Demanding the right
   * tab be extracted first is friction for no benefit when the headers
   * themselves say which is which.
   */
  let chosen: { sheet: string[][]; name: string; headerIndex: number; score: number } | null = null;

  for (const worksheet of workbook.worksheets) {
    const matrix: string[][] = [];
    worksheet.eachRow({ includeEmpty: true }, (row) => {
      const values = Array.isArray(row.values) ? row.values.slice(1) : [];
      matrix.push(values.map(stringifyCell));
    });
    if (matrix.length === 0) continue;

    const headerIndex = findHeaderRow(matrix, wanted);
    const targets = new Set(wanted.map(normaliseHeader));
    const hits = (matrix[headerIndex] ?? []).filter((c) =>
      targets.has(normaliseHeader(c)),
    ).length;

    if (hits > 0 && (!chosen || hits > chosen.score)) {
      chosen = { sheet: matrix, name: worksheet.name, headerIndex, score: hits };
    }
  }

  if (!chosen) {
    const names = workbook.worksheets.map((w) => `"${w.name}"`).join(", ");
    throw new ServiceError(
      "VALIDATION_FAILED",
      `No sheet in this workbook looks like a ${kind} — none had the expected column headers. Sheets found: ${names}.`,
    );
  }

  const parsed = toSheet(chosen.sheet, chosen.headerIndex);
  return { ...parsed, sheetName: chosen.name };
}

function parseCsvFile(text: string, kind: ImportKind): ParsedSheet {
  const delimiter = detectDelimiter(text);

  if (delimiter !== ",") {
    const name = delimiter === ";" ? "semicolons" : "tabs";
    throw new ServiceError(
      "VALIDATION_FAILED",
      `This file appears to be separated by ${name}, not commas — some versions of Excel do this. Re-save it as "CSV UTF-8 (comma delimited)", or upload the .xlsx instead.`,
    );
  }

  const matrix = parseCsv(text, delimiter);
  return toSheet(matrix, findHeaderRow(matrix, [...SHEET_SIGNATURES[kind]]));
}

export async function parseUpload(file: File, kind: ImportKind): Promise<ParsedSheet> {
  if (file.size === 0) {
    throw new ServiceError("VALIDATION_FAILED", "That file is empty.");
  }
  if (file.size > MAX_BYTES) {
    throw new ServiceError(
      "VALIDATION_FAILED",
      `That file is ${(file.size / 1024 / 1024).toFixed(1)} MB. The limit is 25 MB.`,
    );
  }

  const name = file.name.toLowerCase();

  if (name.endsWith(".xlsx") || name.endsWith(".xlsm")) {
    return parseXlsx(await file.arrayBuffer(), kind);
  }

  if (name.endsWith(".csv") || name.endsWith(".txt")) {
    return parseCsvFile(await file.text(), kind);
  }

  if (name.endsWith(".xls")) {
    throw new ServiceError(
      "VALIDATION_FAILED",
      "Old .xls files are not supported. Open it in Excel and save as .xlsx or CSV.",
    );
  }

  throw new ServiceError(
    "VALIDATION_FAILED",
    "Upload a .csv or .xlsx file.",
  );
}
