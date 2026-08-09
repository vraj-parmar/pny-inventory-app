/**
 * CSV parser.
 *
 * Hand-rolled rather than a dependency, for the same reason v1 did: CSV is
 * small enough to get right, and the failure modes that matter are all about
 * real files exported from Excel and Google Sheets — BOMs, CRLF, quoted commas,
 * doubled quotes, newlines inside fields. A parser we own is one we can fix at
 * 11pm during an event.
 *
 * Deliberately NOT handled: alternative delimiters (semicolon, tab). A
 * semicolon-delimited file from a French Excel locale will parse as one column,
 * which `detectDelimiter` catches loudly rather than importing 50,000 people
 * with mangled names.
 */

/** A BOM survives round-trips through Excel and would corrupt the first header. */
const BOM = "﻿";

export function stripBom(input: string): string {
  return input.startsWith(BOM) ? input.slice(1) : input;
}

/**
 * Guesses the delimiter from the header line.
 *
 * French and German Excel default to semicolons. Silently parsing such a file
 * as single-column CSV would import one enormous mangled field per row, so the
 * caller rejects anything that is not a comma with a message the user can act
 * on.
 */
export function detectDelimiter(input: string): "," | ";" | "\t" {
  const firstLine = stripBom(input).split(/\r?\n/, 1)[0] ?? "";
  const counts = {
    ",": (firstLine.match(/,/g) ?? []).length,
    ";": (firstLine.match(/;/g) ?? []).length,
    "\t": (firstLine.match(/\t/g) ?? []).length,
  };
  const best = (Object.entries(counts) as Array<["," | ";" | "\t", number]>).sort(
    (a, b) => b[1] - a[1],
  )[0];
  return best && best[1] > 0 ? best[0] : ",";
}

/**
 * Parses CSV into rows of raw cells.
 *
 * Empty trailing lines are dropped; a blank line in the middle is preserved as
 * an empty row so row numbers still line up with what the user sees in Excel.
 */
export function parseCsv(input: string, delimiter = ","): string[][] {
  const text = stripBom(input);
  const rows: string[][] = [];

  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let index = 0;

  const endField = () => {
    row.push(field);
    field = "";
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };

  while (index < text.length) {
    const char = text[index];

    if (inQuotes) {
      if (char === '"') {
        // A doubled quote inside a quoted field is a literal quote.
        if (text[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        inQuotes = false;
        index += 1;
        continue;
      }
      field += char;
      index += 1;
      continue;
    }

    if (char === '"') {
      inQuotes = true;
      index += 1;
      continue;
    }

    if (char === delimiter) {
      endField();
      index += 1;
      continue;
    }

    if (char === "\r") {
      // CRLF or a lone CR — both end the row.
      endRow();
      index += text[index + 1] === "\n" ? 2 : 1;
      continue;
    }

    if (char === "\n") {
      endRow();
      index += 1;
      continue;
    }

    field += char;
    index += 1;
  }

  // Flush whatever is left, unless the file simply ended with a newline.
  if (field !== "" || row.length > 0) endRow();

  while (rows.length > 0) {
    const last = rows[rows.length - 1];
    if (last && last.length === 1 && last[0] === "") rows.pop();
    else break;
  }

  return rows;
}
