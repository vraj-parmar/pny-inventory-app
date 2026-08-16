import { createSign } from "node:crypto";

/**
 * A minimal Google Sheets client.
 *
 * Deliberately not `googleapis`: that package is tens of megabytes and pulls in
 * every Google API, for a job that is two HTTP calls — mint a JWT, exchange it
 * for a token, write some values. On a serverless function the bundle size is
 * cold-start latency on the busiest day of the event.
 *
 * The service account key is read from `GOOGLE_SERVICE_ACCOUNT_JSON` and never
 * logged, in whole or in part.
 */

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SHEETS_API = "https://sheets.googleapis.com/v4/spreadsheets";
const SCOPE = "https://www.googleapis.com/auth/spreadsheets";

interface ServiceAccount {
  client_email: string;
  private_key: string;
}

export class SheetsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SheetsError";
  }
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function loadServiceAccount(): ServiceAccount {
  const raw = process.env["GOOGLE_SERVICE_ACCOUNT_JSON"];
  if (!raw || raw.trim() === "") {
    throw new SheetsError(
      "GOOGLE_SERVICE_ACCOUNT_JSON is not set, so the backup cannot run.",
    );
  }

  let parsed: unknown;
  try {
    // Accepts both the raw JSON and a base64 copy of it, because pasting
    // multi-line JSON into an environment variable UI mangles the newlines
    // often enough to be worth handling.
    const text = raw.trim().startsWith("{")
      ? raw
      : Buffer.from(raw, "base64").toString("utf8");
    parsed = JSON.parse(text);
  } catch {
    throw new SheetsError(
      "GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON (or base64-encoded JSON).",
    );
  }

  const account = parsed as Partial<ServiceAccount>;
  if (!account.client_email || !account.private_key) {
    throw new SheetsError(
      "The service account JSON is missing client_email or private_key.",
    );
  }

  return {
    client_email: account.client_email,
    // Escaped newlines survive a round trip through most env var UIs; real ones
    // often do not.
    private_key: account.private_key.replace(/\\n/g, "\n"),
  };
}

/** Mints a short-lived access token via the JWT bearer flow. */
async function getAccessToken(): Promise<string> {
  const account = loadServiceAccount();
  const now = Math.floor(Date.now() / 1000);

  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(
    JSON.stringify({
      iss: account.client_email,
      scope: SCOPE,
      aud: TOKEN_URL,
      iat: now,
      exp: now + 3600,
    }),
  );

  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  const signature = base64url(signer.sign(account.private_key));

  const response = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${header}.${claims}.${signature}`,
    }),
  });

  if (!response.ok) {
    // The response body can echo the assertion; report status only.
    throw new SheetsError(
      `Google rejected the service account credentials (HTTP ${response.status}). Check the key is current and the Sheets API is enabled.`,
    );
  }

  const body = (await response.json()) as { access_token?: string };
  if (!body.access_token) {
    throw new SheetsError("Google returned no access token.");
  }
  return body.access_token;
}

export type CellValue = string | number | null;

/**
 * Quotes a tab name for use in an A1 range.
 *
 * Tab names now contain spaces ("WHO HAS WHAT"), and an unquoted range with a
 * space in it is not a parse error — Sheets accepts it and writes somewhere
 * else. Single quotes inside a name are escaped by doubling.
 */
function range(tabName: string, suffix: string): string {
  return `'${tabName.replace(/'/g, "''")}'!${suffix}`;
}

export interface SheetTab {
  name: string;
  columns: string[];
  rows: CellValue[][];
  /**
   * A tab of instructions rather than a grid of records. Gets no filter, and
   * a wide wrapped second column — a filter over prose is noise, and prose in
   * an auto-sized column is a single unreadable line.
   */
  prose?: boolean;
}

async function call(
  token: string,
  path: string,
  init: RequestInit = {},
): Promise<unknown> {
  const response = await fetch(`${SHEETS_API}/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new SheetsError(
      `Sheets API ${response.status}: ${detail.slice(0, 300)}`,
    );
  }

  return response.json();
}

/**
 * Rewrites each tab wholesale (A-13).
 *
 * FULL REWRITE, never incremental: an incremental mirror drifts, and a backup
 * that has quietly diverged is worse than no backup because it is believed.
 * Tabs missing from the spreadsheet are created.
 *
 * One-way only. Nothing here ever reads a cell back — edits made in the Sheet
 * are not a data source (docs/17-backup-and-exports.md).
 */
export async function writeTabs(
  spreadsheetId: string,
  tabs: SheetTab[],
  /**
   * Every tab the mirror owns, including any not rewritten on this run.
   *
   * Without it, a run that skips an unchanged tab sees its own tab as a stray
   * and probes it for emptiness — harmless today only because the emptiness
   * check refuses to delete it. That is one bug away from a backup deleting
   * its own directory, so the set is passed explicitly.
   */
  managedNames: readonly string[] = tabs.map((tab) => tab.name),
): Promise<void> {
  const token = await getAccessToken();

  const meta = (await call(token, spreadsheetId)) as {
    sheets?: Array<{ properties?: { title?: string; sheetId?: number } }>;
  };
  const existing = new Set(
    (meta.sheets ?? []).map((sheet) => sheet.properties?.title).filter(Boolean),
  );

  const missing = tabs.filter((tab) => !existing.has(tab.name));
  if (missing.length > 0) {
    await call(token, `${spreadsheetId}:batchUpdate`, {
      method: "POST",
      body: JSON.stringify({
        requests: missing.map((tab) => ({
          addSheet: { properties: { title: tab.name } },
        })),
      }),
    });
  }

  /**
   * Google creates every new spreadsheet with an empty "Sheet1". Left alone it
   * sits at the end of a backup file looking like something that might matter.
   *
   * Only EMPTY unknown sheets are removed — an empty sheet holds no
   * information, so deleting it destroys nothing. A tab somebody deliberately
   * added and typed in is left exactly where it is: this file is a mirror, not
   * an owner of other people's work.
   */
  const wanted = new Set([...managedNames, ...tabs.map((tab) => tab.name)]);
  const strays = (meta.sheets ?? []).filter(
    (sheet) =>
      sheet.properties?.title &&
      !wanted.has(sheet.properties.title) &&
      sheet.properties.sheetId !== undefined,
  );

  const removable: number[] = [];
  for (const stray of strays) {
    const title = stray.properties?.title;
    if (!title) continue;
    const contents = (await call(
      token,
      `${spreadsheetId}/values/${encodeURIComponent(range(title, "A1:B2"))}`,
    )) as { values?: unknown[][] };
    if (!contents.values || contents.values.length === 0) {
      const id = stray.properties?.sheetId;
      if (id !== undefined) removable.push(id);
    }
  }

  if (removable.length > 0) {
    await call(token, `${spreadsheetId}:batchUpdate`, {
      method: "POST",
      body: JSON.stringify({
        requests: removable.map((sheetId) => ({ deleteSheet: { sheetId } })),
      }),
    });
  }

  // Clear before writing: a shorter result set must not leave yesterday's rows
  // stranded below the new ones, looking current.
  await call(token, `${spreadsheetId}/values:batchClear`, {
    method: "POST",
    body: JSON.stringify({ ranges: tabs.map((tab) => range(tab.name, "A:ZZ")) }),
  });

  /**
   * Grow each tab's grid to fit before writing a single cell.
   *
   * A new Google Sheet is 1000 rows by 26 columns, and `values.update` does NOT
   * auto-expand the way `append` does — writing at row 5001 fails outright with
   * "exceeds grid limits". The directory is ~49,000 rows, so this is not an
   * edge case, it is every production sync.
   *
   * Sized down as well as up: a tab that held 49,000 rows and now holds 200
   * should not keep 48,800 empty ones, which look like data that failed to
   * load.
   *
   * Runs AFTER the clear, not before. The clear sweeps A:ZZ to catch columns a
   * previous layout used; issuing that against a grid already narrowed to nine
   * columns is the same "exceeds grid limits" error in a different coat.
   */
  const sized = (await call(token, spreadsheetId)) as {
    sheets?: Array<{ properties?: { title?: string; sheetId?: number } }>;
  };
  const idByTitle = new Map(
    (sized.sheets ?? []).map((sheet) => [sheet.properties?.title, sheet.properties?.sheetId]),
  );

  const resizes = tabs
    .map((tab) => {
      const sheetId = idByTitle.get(tab.name);
      if (sheetId === undefined) return null;
      return {
        updateSheetProperties: {
          properties: {
            sheetId,
            gridProperties: {
              // +1 for the header, then headroom so a small growth between
              // runs does not need a resize of its own.
              rowCount: Math.max(tab.rows.length + 50, 100),
              columnCount: Math.max(tab.columns.length, 2),
            },
          },
          fields: "gridProperties.rowCount,gridProperties.columnCount",
        },
      };
    })
    .filter((request) => request !== null);

  if (resizes.length > 0) {
    await call(token, `${spreadsheetId}:batchUpdate`, {
      method: "POST",
      body: JSON.stringify({ requests: resizes }),
    });
  }

  /**
   * Written in chunks of whole tabs, and long tabs split further.
   *
   * The directory is ~49,000 rows on its own. One request carrying every tab
   * would be several megabytes of JSON against a 10MB API limit — the kind of
   * thing that works in dev with ten people and fails on the first production
   * sync, which is precisely when nobody is watching.
   */
  const CHUNK_ROWS = 5000;

  for (const tab of tabs) {
    const all = [tab.columns, ...tab.rows];

    for (let offset = 0; offset < all.length; offset += CHUNK_ROWS) {
      const slice = all.slice(offset, offset + CHUNK_ROWS);
      await call(token, `${spreadsheetId}/values:batchUpdate`, {
        method: "POST",
        body: JSON.stringify({
          valueInputOption: "RAW",
          data: [{ range: range(tab.name, `A${offset + 1}`), values: slice }],
        }),
      });
    }
  }

  await formatTabs(token, spreadsheetId, tabs, managedNames);
}

/**
 * Makes the mirror readable by a volunteer under pressure.
 *
 * This is not decoration. The Sheet is the fallback when the app is down on the
 * busiest day: someone will be scrolling it on a phone, looking for one SID,
 * with a queue in front of them. A frozen header, a filter and a visible
 * "overdue" colour are the difference between usable and technically-correct.
 *
 * Re-applied on every run because a full rewrite clears cell formatting, and
 * because someone will inevitably tidy a column and break it.
 */
async function formatTabs(
  token: string,
  spreadsheetId: string,
  tabs: SheetTab[],
  /** Ordered. Drives tab position for EVERY managed tab, written or not. */
  managedNames: readonly string[],
): Promise<void> {
  const meta = (await call(token, spreadsheetId)) as {
    sheets?: Array<{
      properties?: { title?: string; sheetId?: number };
      conditionalFormats?: unknown[];
    }>;
  };

  const byTitle = new Map(
    (meta.sheets ?? []).map((sheet) => [
      sheet.properties?.title,
      {
        id: sheet.properties?.sheetId,
        conditionalCount: (sheet.conditionalFormats ?? []).length,
      },
    ]),
  );

  const requests: unknown[] = [];

  /**
   * Tab ORDER is asserted for every MANAGED tab, not just the ones rewritten
   * on this run — a tab skipped because its data was unchanged still has to
   * stay where it belongs. Skipping this is how "WHO IS WHO" ended up as the
   * last tab after the first sync that left it alone.
   */
  for (const [position, name] of managedNames.entries()) {
    const sheet = byTitle.get(name);
    if (!sheet || sheet.id === undefined) continue;
    requests.push({
      updateSheetProperties: {
        properties: { sheetId: sheet.id, index: position },
        fields: "index",
      },
    });
  }

  for (const tab of tabs) {
    const sheet = byTitle.get(tab.name);
    if (!sheet || sheet.id === undefined) continue;
    const sheetId = sheet.id;

    /**
     * Existing conditional rules are removed FIRST, highest index down.
     * Otherwise every run stacks another copy of the same rule and the file
     * grows until Sheets refuses to open it.
     */
    for (let i = sheet.conditionalCount - 1; i >= 0; i--) {
      requests.push({ deleteConditionalFormatRule: { sheetId, index: i } });
    }

    requests.push({
      updateSheetProperties: {
        properties: { sheetId, gridProperties: { frozenRowCount: 1 } },
        fields: "gridProperties.frozenRowCount",
      },
    });

    requests.push({
      repeatCell: {
        range: { sheetId, startRowIndex: 0, endRowIndex: 1 },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.16, green: 0.21, blue: 0.29 },
            textFormat: {
              bold: true,
              foregroundColor: { red: 1, green: 1, blue: 1 },
            },
            verticalAlignment: "MIDDLE",
          },
        },
        fields: "userEnteredFormat(backgroundColor,textFormat,verticalAlignment)",
      },
    });

    if (tab.prose) {
      // A narrow label column and a wide wrapped column of sentences.
      requests.push({
        updateDimensionProperties: {
          range: { sheetId, dimension: "COLUMNS", startIndex: 0, endIndex: 1 },
          properties: { pixelSize: 190 },
          fields: "pixelSize",
        },
      });
      requests.push({
        updateDimensionProperties: {
          range: { sheetId, dimension: "COLUMNS", startIndex: 1, endIndex: 2 },
          properties: { pixelSize: 640 },
          fields: "pixelSize",
        },
      });
      requests.push({
        repeatCell: {
          range: { sheetId, startRowIndex: 1 },
          cell: { userEnteredFormat: { wrapStrategy: "WRAP", verticalAlignment: "TOP" } },
          fields: "userEnteredFormat(wrapStrategy,verticalAlignment)",
        },
      });
    } else {
      requests.push({
        autoResizeDimensions: {
          dimensions: {
            sheetId,
            dimension: "COLUMNS",
            startIndex: 0,
            endIndex: tab.columns.length,
          },
        },
      });
    }

    // A filter over the header makes the Sheet searchable without formulas,
    // which is the only tool a volunteer has here.
    requests.push({ clearBasicFilter: { sheetId } });
    if (tab.rows.length > 0 && !tab.prose) {
      requests.push({
        setBasicFilter: {
          filter: {
            range: {
              sheetId,
              startRowIndex: 0,
              endRowIndex: tab.rows.length + 1,
              startColumnIndex: 0,
              endColumnIndex: tab.columns.length,
            },
          },
        },
      });
    }

    // Overdue rows in red. The one thing someone is looking for on this tab.
    const overdueColumn = tab.columns.indexOf("Days overdue");
    if (overdueColumn >= 0 && tab.rows.length > 0) {
      requests.push({
        addConditionalFormatRule: {
          index: 0,
          rule: {
            ranges: [
              {
                sheetId,
                startRowIndex: 1,
                endRowIndex: tab.rows.length + 1,
                startColumnIndex: 0,
                endColumnIndex: tab.columns.length,
              },
            ],
            booleanRule: {
              condition: {
                type: "CUSTOM_FORMULA",
                values: [
                  {
                    userEnteredValue: `=$${columnLetter(overdueColumn)}2>0`,
                  },
                ],
              },
              format: {
                backgroundColor: { red: 0.99, green: 0.91, blue: 0.91 },
                textFormat: { foregroundColor: { red: 0.7, green: 0.11, blue: 0.11 } },
              },
            },
          },
        },
      });
    }
  }

  if (requests.length === 0) return;

  await call(token, `${spreadsheetId}:batchUpdate`, {
    method: "POST",
    body: JSON.stringify({ requests }),
  });
}

/** 0 -> A, 25 -> Z, 26 -> AA. */
function columnLetter(index: number): string {
  let result = "";
  let n = index;
  while (n >= 0) {
    result = String.fromCharCode((n % 26) + 65) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}
