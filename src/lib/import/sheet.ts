import { detectDelimiter, parseCsv } from "@/lib/import/csv";
import { ServiceError } from "@/lib/errors";

/**
 * Reads a CSV or XLSX upload into rows keyed by normalised header.
 *
 * Headers are matched on TEXT, not position (docs/18-operations-runbook.md), so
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

function toSheet(matrix: string[][]): ParsedSheet {
  const headerRow = matrix[0];
  if (!headerRow || headerRow.every((h) => h.trim() === "")) {
    throw new ServiceError(
      "VALIDATION_FAILED",
      "The first row must contain column headers.",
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

  matrix.slice(1).forEach((raw, index) => {
    // +2: one for the header row, one to make it 1-based like Excel.
    const rowNumber = index + 2;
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
function stringifyCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) return value.toISOString().slice(0, 10);

  if (typeof value === "object") {
    const candidate = value as { text?: unknown; result?: unknown; richText?: unknown };
    if (typeof candidate.text === "string") return candidate.text.trim();
    if (candidate.result !== undefined) return stringifyCell(candidate.result);
    if (Array.isArray(candidate.richText)) {
      return candidate.richText
        .map((part) => stringifyCell((part as { text?: unknown }).text))
        .join("")
        .trim();
    }
  }

  return String(value).trim();
}

async function parseXlsx(buffer: ArrayBuffer): Promise<ParsedSheet> {
  // Imported lazily: exceljs is large and only ever needed on an import request.
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);

  const worksheet = workbook.worksheets[0];
  if (!worksheet) {
    throw new ServiceError("VALIDATION_FAILED", "The spreadsheet has no sheets.");
  }

  const matrix: string[][] = [];
  worksheet.eachRow({ includeEmpty: true }, (row) => {
    const values = Array.isArray(row.values) ? row.values.slice(1) : [];
    matrix.push(values.map(stringifyCell));
  });

  return toSheet(matrix);
}

function parseCsvFile(text: string): ParsedSheet {
  const delimiter = detectDelimiter(text);

  if (delimiter !== ",") {
    const name = delimiter === ";" ? "semicolons" : "tabs";
    throw new ServiceError(
      "VALIDATION_FAILED",
      `This file appears to be separated by ${name}, not commas — some versions of Excel do this. Re-save it as "CSV UTF-8 (comma delimited)", or upload the .xlsx instead.`,
    );
  }

  return toSheet(parseCsv(text, delimiter));
}

export async function parseUpload(file: File): Promise<ParsedSheet> {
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
    return parseXlsx(await file.arrayBuffer());
  }

  if (name.endsWith(".csv") || name.endsWith(".txt")) {
    return parseCsvFile(await file.text());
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
