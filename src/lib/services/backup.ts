import type { CellValue, FormulaTab, SheetTab } from "@/lib/google-sheets";
import { SheetsError, ensureFormulaTabs, writeTabs } from "@/lib/google-sheets";
import { writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import {
  startOfDayInParis,
  toDbDate,
  today as todayInParis,
} from "@/lib/dates";
import { ServiceError } from "@/lib/errors";
import { requireCapability } from "@/lib/service";

/**
 * The Google Sheet mirror (FR-113, docs/17-backup-and-exports.md).
 *
 * The question this answers is not "can the data be recovered" — Neon's
 * point-in-time recovery does that. It is "if the app is down for two hours on
 * the busiest day, can the desk keep working?" That is why the tabs are chosen
 * for a volunteer standing at a table, not to mirror the schema.
 *
 * TWO THINGS IT DELIBERATELY DOES NOT CONTAIN:
 *
 *  - **Phone numbers.** Mirroring them into a spreadsheet on a schedule
 *    would quietly undo the entire reveal-on-request policy, because a
 *    spreadsheet has no concept of an audited read. Chasing uses the per-person
 *    reveal or the owner-only contact export.
 *  - **The audit log and internal ids.** The Sheet speaks SIDs and item codes —
 *    the identifiers a human can act on.
 */

function composeLocation(
  rack: number | null,
  rowLetter: string | null,
  box: number | null,
): string {
  const parts: string[] = [];
  if (rack !== null) parts.push(`Rack ${rack}`);
  if (rowLetter) parts.push(`Row ${rowLetter}`);
  if (box !== null) parts.push(`Box ${box}`);
  return parts.join(" · ");
}

function isoDate(value: Date | null): string {
  return value ? value.toISOString().slice(0, 10) : "";
}

/**
 * The tab set, built once and used by BOTH the Sheet mirror and the downloadable
 * Excel copy.
 *
 * Shared deliberately: two builders would drift, and the day you compare the
 * Sheet against the workbook to work out what happened is precisely the day
 * they must agree.
 */
export async function buildBackupTabs(
  options: { includePeople?: boolean; syncedAt?: Date } = {},
): Promise<SheetTab[]> {
  const [whoHasWhat, onTheShelf, whoIsWho, today, awaiting, groups, damage] =
    await Promise.all([
      whoHasWhatTab(),
      onTheShelfTab(),
      options.includePeople === false ? null : whoIsWhoTab(),
      todayTab(),
      awaitingCheckTab(),
      groupsTab(),
      damageLossTab(),
    ]);

  // Order matters: this is the order the tabs appear in, and the first three
  // are the ones somebody actually opens.
  return [
    startTab(options.syncedAt ?? new Date()),
    whoHasWhat,
    onTheShelf,
    ...(whoIsWho ? [whoIsWho] : []),
    today,
    awaiting,
    groups,
    damage,
  ];
}

export interface BackupResult {
  tabs: Array<{ name: string; rows: number }>;
  durationMs: number;
  /** True when the directory was unchanged and its tab was left alone. */
  skippedPeople: boolean;
}

/**
 * Should the People tab be rewritten?
 *
 * The directory is ~49,000 rows and changes only on an import. Rewriting it
 * on every run is roughly 200,000 cells of API traffic to reproduce an
 * identical tab, and it is the one thing likely to push a cron run past its
 * function timeout. So it is rewritten only when the row count or the most
 * recent edit has moved.
 */
/**
 * Bumped whenever the WHO IS WHO tab's COLUMNS change.
 *
 * The signature below asks "has the data moved", and for a year that was the
 * same question as "would the output differ". It stopped being the same
 * question the moment a column was added: nobody had edited a person, so the
 * skip held, and the new column would simply never have appeared — the sync
 * reporting success every time while quietly emitting the old shape.
 *
 * A layout change is a reason to rewrite, so it belongs in the signature.
 *
 *   1 — SID, Name, First name, Surname, Gents/Ladies
 *   2 — ...plus Type (Directory / Temporary), 2026-08-20
 */
const PEOPLE_TAB_VERSION = 2;

async function peopleChanged(): Promise<{ changed: boolean; signature: string }> {
  const [count, latest] = await Promise.all([
    db.person.count(),
    db.person.aggregate({ _max: { updatedAt: true } }),
  ]);

  const signature = `v${PEOPLE_TAB_VERSION}:${count}:${latest._max.updatedAt?.toISOString() ?? "never"}`;

  const previous = await db.auditLog.findFirst({
    where: { action: "BACKUP_SYNCED" },
    orderBy: { id: "desc" },
    select: { data: true },
  });

  const stored =
    previous?.data && typeof previous.data === "object" && !Array.isArray(previous.data)
      ? (previous.data as Record<string, unknown>)["peopleSignature"]
      : undefined;

  return { changed: stored !== signature, signature };
}

/**
 * TAB NAMES ARE INSTRUCTIONS, NOT LABELS.
 *
 * "Outstanding" is what a developer calls the query. "WHO HAS WHAT" is what a
 * volunteer is trying to find out at 9am with a queue in front of them, and it
 * is the difference between opening the right tab first time and opening three.
 * The order below is the order they appear in.
 */
export const TAB = {
  start: "START HERE",
  whoHasWhat: "WHO HAS WHAT",
  onTheShelf: "ON THE SHELF",
  whoIsWho: "WHO IS WHO",
  today: "Today",
  awaiting: "Awaiting check",
  groups: "Groups",
  damage: "Damage & loss",
  meta: "Meta",

  /**
   * THE DESK TABS. Created once, then never touched by a sync.
   *
   * These are where a volunteer works when the app is unavailable. Everything
   * else in this file is read-only reference data; this is the part somebody
   * types into, so it must survive the mirror rather than be rebuilt by it.
   */
  deskEntry: "DESK ENTRY",
  liveStock: "LIVE STOCK",
  checkPerson: "CHECK A PERSON",
} as const;

/**
 * The canonical left-to-right order, asserted on every sync.
 *
 * Listed explicitly rather than derived from `TAB`'s key order, so changing the
 * order is a deliberate edit to this line and not a side effect of moving a
 * property around.
 */
/**
 * Tabs hidden by default so the file opens on what a volunteer needs.
 *
 * They are still written, still correct, and still what the desk tabs read
 * from — hidden is presentation, not exclusion. Right-click any tab and choose
 * "Show all" if you want them back.
 *
 * `Groups` deliberately stays visible: if the app is down on PNY day, that tab
 * is a hundred groups' plans and nothing else replaces it.
 */
export const HIDDEN_BY_DEFAULT: ReadonlySet<string> = new Set([
  "WHO HAS WHAT",
  "ON THE SHELF",
  "WHO IS WHO",
  "Today",
  "Awaiting check",
  "Damage & loss",
  "Meta",
]);

export const MANAGED_TAB_ORDER: readonly string[] = [
  TAB.start,
  // The desk tabs sit second, third and fourth: when the app is down these are
  // what people need, and a tab nobody can find is a tab nobody uses.
  TAB.deskEntry,
  TAB.liveStock,
  TAB.checkPerson,
  TAB.whoHasWhat,
  TAB.onTheShelf,
  TAB.whoIsWho,
  TAB.today,
  TAB.awaiting,
  TAB.groups,
  TAB.damage,
  TAB.meta,
];

/** How many formula rows to lay down. 500 movements is a very busy day. */
const DESK_ROWS = 500;

/**
 * The desk tabs (created once, never overwritten).
 *
 * Formulas are written per row rather than as clever ARRAYFORMULA one-liners.
 * There are 85 items and a few hundred movements, so the cost is nothing, and a
 * volunteer — or whoever is debugging at 9am — can read a single cell and see
 * exactly what it does. That readability is worth more here than elegance.
 */
export function deskTabs(): FormulaTab[] {
  const entryRows: CellValue[][] = [];
  for (let i = 0; i < DESK_ROWS; i++) {
    const row = i + 2;
    entryRows.push([
      "",
      "",
      // Names and item descriptions fill themselves in, and say so loudly when
      // the SID or code is not recognised — the app hard-blocks an unknown SID,
      // so the fallback must at least warn.
      /**
       * Name, plus a loud marker when the ID is a temporary one.
       *
       * Without this the offline desk resolves a T- SID exactly like a
       * directory SID and nobody can tell the difference — which is the one
       * thing the paper fallback most needs to show, since a temporary person
       * is by definition somebody nobody could verify.
       */
      `=IF($B${row}="","",IFERROR(VLOOKUP(TO_TEXT($B${row}),'${TAB.whoIsWho}'!$A:$B,2,FALSE)&IF(IFERROR(VLOOKUP(TO_TEXT($B${row}),'${TAB.whoIsWho}'!$A:$F,6,FALSE),"")="Temporary"," ⚠ TEMPORARY ID",""),"⚠ SID not in directory"))`,
      "",
      `=IF($D${row}="","",IFERROR(VLOOKUP(TO_TEXT($D${row}),'${TAB.onTheShelf}'!$B:$C,2,FALSE),"⚠ item code not found"))`,
      "",
      "",
      "",
      "",
      "",
    ]);
  }

  const stockRows: CellValue[][] = [];
  for (let i = 0; i < 300; i++) {
    const row = i + 2;
    const code = `$A${row}`;
    const sumif = (extra: string) =>
      `SUMIFS('${TAB.deskEntry}'!$F:$F,'${TAB.deskEntry}'!$D:$D,${code}${extra})`;
    stockRows.push([
      `=IFERROR('${TAB.onTheShelf}'!B${row},"")`,
      `=IFERROR('${TAB.onTheShelf}'!C${row},"")`,
      // Location lives here so this is the ONLY item tab a volunteer needs —
      // otherwise they bounce to ON THE SHELF purely to find out where a thing
      // is, and that tab may as well stay hidden.
      `=IFERROR('${TAB.onTheShelf}'!A${row},"")`,
      `=IF(${code}="","",IFERROR('${TAB.onTheShelf}'!E${row},""))`,
      `=IF(${code}="","",${sumif(`,'${TAB.deskEntry}'!$G:$G,"OUT"`)})`,
      `=IF(${code}="","",${sumif(`,'${TAB.deskEntry}'!$G:$G,"IN",'${TAB.deskEntry}'!$H:$H,"Good"`)})`,
      `=IF(${code}="","",${sumif(`,'${TAB.deskEntry}'!$G:$G,"IN",'${TAB.deskEntry}'!$H:$H,"Damaged"`)}+${sumif(`,'${TAB.deskEntry}'!$G:$G,"IN",'${TAB.deskEntry}'!$H:$H,"Lost"`)})`,
      `=IF(${code}="","",D${row}-E${row}+F${row})`,
    ]);
  }

  const personRows: CellValue[][] = [];
  for (let i = 0; i < 300; i++) {
    /**
     * Placed at sheet row 5 onwards: the header is row 1, then name, blank and
     * the table's own header. Getting this offset wrong is silent — the row
     * still renders, it just computes using the row BELOW it, so every number
     * is somebody else's. It read zero for a person who had taken three.
     */
    const row = i + 5;
    const code = `$A${row}`;
    personRows.push([
      `=IFERROR('${TAB.onTheShelf}'!B${row - 3},"")`,
      `=IFERROR('${TAB.onTheShelf}'!C${row - 3},"")`,
      `=IF(${code}="","",SUMIFS('${TAB.whoHasWhat}'!$F:$F,'${TAB.whoHasWhat}'!$A:$A,TO_TEXT($B$1),'${TAB.whoHasWhat}'!$D:$D,${code}))`,
      `=IF(${code}="","",SUMIFS('${TAB.deskEntry}'!$F:$F,'${TAB.deskEntry}'!$B:$B,TO_TEXT($B$1),'${TAB.deskEntry}'!$D:$D,${code},'${TAB.deskEntry}'!$G:$G,"OUT"))`,
      `=IF(${code}="","",SUMIFS('${TAB.deskEntry}'!$F:$F,'${TAB.deskEntry}'!$B:$B,TO_TEXT($B$1),'${TAB.deskEntry}'!$D:$D,${code},'${TAB.deskEntry}'!$G:$G,"IN"))`,
      `=IF(${code}="","",C${row}+D${row}-E${row})`,
    ]);
  }

  return [
    {
      name: TAB.deskEntry,
      columns: [
        "When", "SID", "Name (fills itself in)", "Item code",
        "Item (fills itself in)", "Quantity", "Out or In", "Condition",
        "Volunteer", "Entered into the app?",
      ],
      rows: entryRows,
      validations: [
        { columnIndex: 6, values: ["OUT", "IN"] },
        { columnIndex: 7, values: ["Good", "Damaged", "Lost"] },
        { columnIndex: 9, values: ["No", "Yes"] },
      ],
      widths: [
        { columnIndex: 2, pixels: 190 },
        { columnIndex: 4, pixels: 240 },
        { columnIndex: 9, pixels: 165 },
      ],
      // SID and item code are TEXT. A typed 99338 stored as a number matches
      // nothing, and leading zeros in an SID are significant.
      textColumns: [1, 3],
      protectedColumns: [
        { columnIndex: 2, description: "Fills in from the SID — no need to type here" },
        { columnIndex: 4, description: "Fills in from the item code — no need to type here" },
      ],
    },
    {
      name: TAB.liveStock,
      columns: [
        "Item code", "Item", "Where it lives", "On shelf at last sync",
        "Taken out since", "Brought back since", "Damaged or lost since",
        "ON SHELF NOW",
      ],
      rows: stockRows,
      widths: [
        { columnIndex: 1, pixels: 240 },
        { columnIndex: 2, pixels: 190 },
        { columnIndex: 7, pixels: 130 },
      ],
    },
    {
      name: TAB.checkPerson,
      columns: ["Type an SID here →", "", "", "", "", ""],
      rows: [
        // B1 is the input; B2 resolves the name so the volunteer can read it
        // back before handing anything over.
        [
          "Their name",
          `=IF($B$1="","",IFERROR(VLOOKUP(TO_TEXT($B$1),'${TAB.whoIsWho}'!$A:$B,2,FALSE)&IF(IFERROR(VLOOKUP(TO_TEXT($B$1),'${TAB.whoIsWho}'!$A:$F,6,FALSE),"")="Temporary"," ⚠ TEMPORARY ID",""),"⚠ SID not in directory"))`,
          "", "", "", "",
        ],
        ["", "", "", "", "", ""],
        [
          "Item code", "Item", "Owed at last sync", "Taken since",
          "Brought back since", "STILL OWES NOW",
        ],
        ...personRows,
      ],
      widths: [
        { columnIndex: 0, pixels: 150 },
        { columnIndex: 1, pixels: 240 },
        { columnIndex: 5, pixels: 130 },
      ],
      // B1 is where the SID is typed; row 4 is the table's own header.
      inputCells: [{ row: 0, column: 1 }],
      boldRows: [3],
    },
  ];
}

/**
 * The cover tab.
 *
 * Someone opens this file because something has gone wrong, which is the worst
 * moment to work out how it is meant to be used. So the file explains itself,
 * leads with how stale it is, and says plainly that writing in it achieves
 * nothing — the single most likely mistake.
 */
function startTab(syncedAt: Date): SheetTab {
  const stamp = syncedAt.toLocaleString("en-GB", {
    timeZone: "Europe/Paris",
    dateStyle: "full",
    timeStyle: "short",
  });

  return {
    name: TAB.start,
    prose: true,
    columns: ["PNY Inventory — backup copy", ""],
    rows: [
      ["Last synced", `${stamp} (Paris time)`],
      ["Refreshes", "Every 2 hours while the app is running"],
      ["", ""],
      ["IF THE APP IS DOWN", ""],
      ["1", `Type what happens on the "${TAB.deskEntry}" tab — one row per item going out or coming back. Names and item names fill themselves in.`],
      ["2", `"${TAB.liveStock}" then shows what is left on the shelf, updating as you type.`],
      ["3", `To check what somebody already has, put their SID in the yellow box on "${TAB.checkPerson}".`],
      ["4", `Only the ${TAB.deskEntry} tab is yours to type in. Every other tab is overwritten automatically and anything typed there is lost.`],
      ["5", "When the app is back, type the rows into it, tick \"Entered into the app?\" as you go, then run Reconciliation from the Admin screen."],
      ["", ""],
      ["WHAT THIS CANNOT DO", ""],
      ["No double-checking", "The app stops someone returning more than they took, and stops two desks lending the same last item. A spreadsheet cannot. Check the numbers look sensible before handing anything over."],
      ["End-of-day checks", "Skipped while running this way. Returns count as back on the shelf immediately, which the app would not do until the count is verified."],
      ["", ""],
      ["THINGS TO KNOW", ""],
      ["Mostly a copy", `Every tab except "${TAB.deskEntry}" is overwritten from the app roughly every 2 hours. The desk tabs are never overwritten — what you type there stays.`],
      ["No phone numbers", "Deliberately. Use the app's Show number button, which records who looked; or ask the owner for the contact export."],
      ["Quantities", 'Every figure is "still owed" — what someone genuinely has left to hand back. It is never the gross amount they ever took.'],
      ["Red rows", "Overdue. The due date has passed and the items are still out."],
      ["", ""],
      ["IF THIS FILE IS ALSO UNAVAILABLE", ""],
      ["Excel copy", "Admin → Exports → Full backup workbook. Take one before the event and keep it offline."],
    ],
  };
}

async function whoHasWhatTab(): Promise<SheetTab> {
  const today = todayInParis();
  // A `date` column, so UTC midnight is the right comparison here.
  const cutoff = toDbDate(today);

  const rows = await db.$queryRaw<
    Array<{
      sid: string;
      firstName: string;
      surname: string;
      gender: string;
      code: string;
      name: string;
      stillOwed: number;
      dueDate: Date;
      rack: number | null;
      rowLetter: string | null;
      box: number | null;
    }>
  >`
    SELECT p.sid, p."firstName", p.surname, p.gender::text AS gender, i.code, i.name,
           SUM(cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty")::int AS "stillOwed",
           MIN(cl."expectedReturnDate") AS "dueDate",
           i.rack, i."rowLetter", i.box
    FROM "CheckoutLine" cl
    JOIN "CheckoutTransaction" ct ON ct.id = cl."transactionId"
    JOIN "Person" p ON p.id = cl."personId"
    JOIN "Item" i ON i.id = cl."itemId"
    WHERE ct.status IN ('AWAITING_HANDOVER', 'COMPLETED')
      AND cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty" > 0
    GROUP BY p.sid, p."firstName", p.surname, p.gender, i.code, i.name, i.rack, i."rowLetter", i.box
    ORDER BY MIN(cl."expectedReturnDate") ASC, p.sid ASC
  `;

  return {
    name: TAB.whoHasWhat,
    columns: [
      "SID", "Name", "Gents/Ladies", "Item code", "Item",
      "Still owed", "Due back", "Days overdue", "Where it lives",
    ],
    rows: rows.map((row) => {
      const daysOverdue = Math.max(
        0,
        Math.floor((cutoff.getTime() - row.dueDate.getTime()) / 86_400_000),
      );
      return [
        row.sid,
        `${row.firstName} ${row.surname}`.trim(),
        row.gender === "GENTS" ? "Gents" : "Ladies",
        row.code,
        row.name,
        row.stillOwed,
        isoDate(row.dueDate),
        daysOverdue,
        composeLocation(row.rack, row.rowLetter, row.box),
      ];
    }),
  };
}

async function onTheShelfTab(): Promise<SheetTab> {
  /**
   * Queries the database DIRECTLY rather than going through `listItems`.
   *
   * The mirror runs from a cron with no session, so anything that calls
   * `requireCapability` throws "You are not signed in" — which is correct
   * behaviour from the service and the wrong layer to be asking. A scheduled
   * system job is not a user and must not borrow one's permissions.
   */
  const { quantitiesForItems } = await import("@/lib/quantities");

  const items = await db.item.findMany({
    where: { isActive: true },
    select: {
      id: true,
      code: true,
      name: true,
      type: true,
      totalQty: true,
      damagedQty: true,
      lostQty: true,
      rack: true,
      rowLetter: true,
      box: true,
    },
    orderBy: [
      { rack: { sort: "asc", nulls: "last" } },
      { rowLetter: { sort: "asc", nulls: "last" } },
      { box: { sort: "asc", nulls: "last" } },
      { code: "asc" },
    ],
  });

  const quantities = await quantitiesForItems(db, items);

  return {
    name: TAB.onTheShelf,
    columns: [
      "Where it lives", "Item code", "Item", "Type",
      "Should be on shelf", "Out on loan", "Total", "Damaged", "Lost",
    ],
    rows: items.map((item) => {
      const q = quantities.get(item.id);
      return [
        // Location FIRST: this tab is read while walking the racks.
        composeLocation(item.rack, item.rowLetter, item.box) || "Not placed yet",
        item.code,
        item.name,
        item.type === "PROP" ? "Prop" : "Costume",
        q?.available ?? 0,
        q?.onLoan ?? 0,
        item.totalQty,
        item.damagedQty,
        item.lostQty,
      ];
    }),
  };
}

async function whoIsWhoTab(): Promise<SheetTab> {
  const people = await db.person.findMany({
    where: { isActive: true },
    // No contact relation selected at all — the number is absent from the
    // query, not filtered out of the result.
    select: {
      sid: true,
      firstName: true,
      surname: true,
      gender: true,
      isTemporary: true,
    },
    orderBy: [{ surname: "asc" }, { firstName: "asc" }],
  });

  return {
    name: TAB.whoIsWho,
    columns: [
      "SID", "Name", "First name", "Surname", "Gents/Ladies",
      // Column F. Appended rather than inserted, so the name lookups on DESK
      // ENTRY and CHECK A PERSON keep working — they read column 2.
      "Type",
    ],
    rows: people.map((person) => [
      person.sid,
      // Full name first so a filter on one column finds "Nikhil Patel".
      `${person.firstName} ${person.surname}`.trim(),
      person.firstName,
      person.surname,
      person.gender === "GENTS" ? "Gents" : "Ladies",
      person.isTemporary ? "Temporary" : "Directory",
    ]),
  };
}

async function todayTab(): Promise<SheetTab> {
  const today = todayInParis();
  // `createdAt` is a timestamp, so "today" starts at midnight in Paris.
  const start = startOfDayInParis(today);

  const [checkouts, returns] = await Promise.all([
    db.checkoutLine.findMany({
      where: { transaction: { createdAt: { gte: start } } },
      select: {
        qty: true,
        item: { select: { code: true, name: true } },
        person: { select: { sid: true, firstName: true, surname: true } },
        transaction: {
          select: { createdAt: true, performedBy: { select: { email: true, name: true } } },
        },
      },
    }),
    db.returnLine.findMany({
      where: { returnTransaction: { createdAt: { gte: start } } },
      select: {
        qty: true,
        condition: true,
        item: { select: { code: true, name: true } },
        returnTransaction: {
          select: {
            createdAt: true,
            person: { select: { sid: true, firstName: true, surname: true } },
            performedBy: { select: { email: true, name: true } },
          },
        },
      },
    }),
  ]);

  const time = (value: Date) =>
    value.toLocaleTimeString("en-GB", {
      timeZone: "Europe/Paris",
      hour: "2-digit",
      minute: "2-digit",
    });

  const rows: CellValue[][] = [
    ...checkouts.map((line): CellValue[] => [
      time(line.transaction.createdAt),
      "Took out",
      line.person.sid,
      `${line.person.firstName} ${line.person.surname}`.trim(),
      line.item.code,
      line.item.name,
      line.qty,
      "",
      line.transaction.performedBy?.name ?? line.transaction.performedBy?.email ?? "",
    ]),
    ...returns.map((line): CellValue[] => [
      time(line.returnTransaction.createdAt),
      "Brought back",
      line.returnTransaction.person.sid,
      `${line.returnTransaction.person.firstName} ${line.returnTransaction.person.surname}`.trim(),
      line.item.code,
      line.item.name,
      line.qty,
      line.condition === "GOOD" ? "" : line.condition === "DAMAGED" ? "Damaged" : "Lost",
      line.returnTransaction.performedBy?.name ??
        line.returnTransaction.performedBy?.email ??
        "",
    ]),
  ].sort((a, b) => String(b[0]).localeCompare(String(a[0])));

  return {
    name: TAB.today,
    columns: [
      "Time", "What happened", "SID", "Name", "Item code", "Item",
      "Quantity", "Condition", "Volunteer",
    ],
    rows,
  };
}

async function awaitingCheckTab(): Promise<SheetTab> {
  const lines = await db.returnLine.findMany({
    where: { eodStatus: "AWAITING_EOD" },
    select: {
      qty: true,
      condition: true,
      createdAt: true,
      item: { select: { code: true, name: true, rack: true, rowLetter: true, box: true } },
      returnTransaction: {
        select: { person: { select: { sid: true, firstName: true, surname: true } } },
      },
    },
    orderBy: [{ item: { rack: "asc" } }, { item: { rowLetter: "asc" } }, { item: { box: "asc" } }],
  });

  return {
    name: TAB.awaiting,
    columns: [
      "Where it lives", "Item code", "Item", "Quantity",
      "Condition", "Handed in by SID", "Name", "Handed in at",
    ],
    rows: lines.map((line) => [
      composeLocation(line.item.rack, line.item.rowLetter, line.item.box) || "Not placed yet",
      line.item.code,
      line.item.name,
      line.qty,
      line.condition === "GOOD" ? "Good" : line.condition === "DAMAGED" ? "Damaged" : "Lost",
      line.returnTransaction.person.sid,
      `${line.returnTransaction.person.firstName} ${line.returnTransaction.person.surname}`.trim(),
      line.createdAt.toLocaleString("en-GB", {
        timeZone: "Europe/Paris",
        dateStyle: "short",
        timeStyle: "short",
      }),
    ]),
  };
}

async function groupsTab(): Promise<SheetTab> {
  const groups = await db.group.findMany({
    select: {
      name: true,
      gender: true,
      isPacked: true,
      leadPerson: { select: { sid: true, firstName: true, surname: true } },
      allocations: {
        select: {
          plannedQty: true,
          packedQty: true,
          item: {
            select: { code: true, name: true, rack: true, rowLetter: true, box: true },
          },
        },
      },
    },
    orderBy: { name: "asc" },
  });

  const rows: CellValue[][] = [];
  for (const group of groups) {
    for (const allocation of group.allocations) {
      rows.push([
        group.name,
        group.leadPerson.sid,
        `${group.leadPerson.firstName} ${group.leadPerson.surname}`.trim(),
        group.gender === "GENTS" ? "Gents" : "Ladies",
        allocation.item.code,
        allocation.item.name,
        allocation.plannedQty,
        allocation.packedQty ?? "",
        group.isPacked ? "Packed" : "Not packed",
        composeLocation(allocation.item.rack, allocation.item.rowLetter, allocation.item.box),
      ]);
    }
  }

  return {
    name: TAB.groups,
    columns: [
      "Group", "Lead SID", "Lead name", "Gents/Ladies", "Item code", "Item",
      "Planned", "Packed", "Group status", "Where it lives",
    ],
    rows,
  };
}

async function damageLossTab(): Promise<SheetTab> {
  const lines = await db.returnLine.findMany({
    where: { condition: { in: ["DAMAGED", "LOST"] } },
    select: {
      qty: true,
      condition: true,
      note: true,
      createdAt: true,
      item: { select: { code: true, name: true } },
      returnTransaction: {
        select: { person: { select: { sid: true, firstName: true, surname: true } } },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  return {
    name: TAB.damage,
    columns: [
      "Date", "Item code", "Item", "Quantity", "Damaged or lost",
      "SID", "Name", "Note",
    ],
    rows: lines.map((line) => [
      isoDate(line.createdAt),
      line.item.code,
      line.item.name,
      line.qty,
      line.condition === "DAMAGED" ? "Damaged" : "Lost",
      line.returnTransaction.person.sid,
      `${line.returnTransaction.person.firstName} ${line.returnTransaction.person.surname}`.trim(),
      line.note ?? "",
    ]),
  };
}

/**
 * Runs the mirror.
 *
 * Not wrapped in `auditedTransaction`: this changes nothing in our database, so
 * there is no mutation for an audit row to be atomic with. It writes its
 * `BACKUP_SYNCED` row after the fact, and a FAILED run is recorded too —
 * silence is exactly how a dead backup goes unnoticed for a fortnight.
 */
export async function runBackup(
  /**
   * Who asked for this, when a person did.
   *
   * Absent for a scheduled run — a cron is not a user and must not borrow one's
   * identity. Present for the button, because "who last refreshed the backup,
   * and when" is the first question asked when the Sheet looks stale.
   */
  actor?: { id: string; email: string },
): Promise<BackupResult> {
  const started = Date.now();

  /**
   * EVERY failure path is inside this try, including a missing configuration.
   *
   * The check used to sit above it, so an unset BACKUP_SHEET_ID threw before
   * anything was recorded — the backup silently never ran, which is the exact
   * failure this audit row exists to make visible.
   */
  let signature = "";

  try {
    const spreadsheetId = process.env["BACKUP_SHEET_ID"];
    if (!spreadsheetId || spreadsheetId.trim() === "") {
      throw new ServiceError(
        "VALIDATION_FAILED",
        "BACKUP_SHEET_ID is not set, so there is nowhere to mirror to.",
      );
    }

    const people = await peopleChanged();
    const changed = people.changed;
    signature = people.signature;

    const syncedAt = new Date();
    const tabs = await buildBackupTabs({ includePeople: changed, syncedAt });

    const durationMs = Date.now() - started;

    const meta: SheetTab = {
      name: TAB.meta,
      columns: ["Detail", "Value"],
      rows: [
        [
          "Last sync (Paris)",
          syncedAt.toLocaleString("en-GB", {
            timeZone: "Europe/Paris",
            dateStyle: "full",
            timeStyle: "medium",
          }),
        ],
        ["Last sync (UTC)", syncedAt.toISOString()],
        ["Event date", todayInParis()],
        ["Took", `${durationMs} ms`],
        [
          `"${TAB.whoIsWho}" tab`,
          changed
            ? "Rewritten — the directory changed"
            : "Unchanged since the last sync, so it was left alone",
        ],
        ["", ""],
        ["ROWS PER TAB", ""],
        ...tabs
          .filter((tab) => tab.name !== TAB.start)
          .map((tab): CellValue[] => [tab.name, tab.rows.length]),
      ],
    };

    // Every tab the mirror owns, so a skipped one is never mistaken for a stray.
    await writeTabs(spreadsheetId, [...tabs, meta], MANAGED_TAB_ORDER, HIDDEN_BY_DEFAULT);

    /**
     * Seeded AFTER the mirror tabs, and only when absent.
     *
     * They reference WHO IS WHO and ON THE SHELF by name, so those must exist
     * first or every formula lands as #REF! on a brand-new spreadsheet.
     */
    const seeded = await ensureFormulaTabs(spreadsheetId, deskTabs());

    const result: BackupResult = {
      tabs: tabs.map((tab) => ({ name: tab.name, rows: tab.rows.length })),
      durationMs: Date.now() - started,
      skippedPeople: !changed,
    };

    await writeAudit(db, {
      action: "BACKUP_SYNCED",
      outcome: "SUCCESS",
      ...(actor ? { actorUserId: actor.id, actorEmail: actor.email } : {}),
      summary: `${actor ? "Backup run by hand" : "Scheduled backup"} — mirrored ${tabs.length} tab(s) in ${result.durationMs}ms`,
      data: {
        trigger: actor ? "manual" : "scheduled",
        tabs: result.tabs,
        durationMs: result.durationMs,
        skippedPeople: result.skippedPeople,
        ...(seeded.length > 0 ? { seededDeskTabs: seeded } : {}),
        // Carried forward so the next run can tell whether the directory moved.
        peopleSignature: signature,
      },
    });

    return result;
  } catch (error) {
    const message =
      error instanceof SheetsError || error instanceof ServiceError
        ? error.message
        : "The backup failed for an unexpected reason.";

    await writeAudit(db, {
      action: "BACKUP_SYNCED",
      outcome: "FAILURE",
      ...(actor ? { actorUserId: actor.id, actorEmail: actor.email } : {}),
      summary: `Backup FAILED: ${message}`,
      // The previous signature is not carried forward, so the next successful
      // run rewrites People rather than trusting a sync that never landed.
      data: { error: message, trigger: actor ? "manual" : "scheduled" },
    });

    throw error;
  }
}

/**
 * The button's entry point (FR-113, capability `backup.runNow`).
 *
 * `runBackup` itself is deliberately unauthenticated — it is called from a cron
 * where there is no session, and a scheduled job must not go through a check
 * meant for a person. This wrapper is the one people reach, and it is where the
 * capability is enforced: admins and owners, nobody else.
 */
export async function runBackupNow(): Promise<BackupResult> {
  const actor = await requireCapability("backup.runNow");
  return runBackup({ id: actor.id, email: actor.email });
}

/** Freshness for the dashboard. A backup nobody can see the age of is not trusted. */
export async function getLastBackup(): Promise<{
  at: Date;
  outcome: string;
  summary: string;
  consecutiveFailures: number;
} | null> {
  const recent = await db.auditLog.findMany({
    where: { action: "BACKUP_SYNCED" },
    orderBy: { id: "desc" },
    take: 10,
    select: { at: true, outcome: true, summary: true },
  });

  const latest = recent[0];
  if (!latest) return null;

  let consecutiveFailures = 0;
  for (const entry of recent) {
    if (entry.outcome === "FAILURE") consecutiveFailures++;
    else break;
  }

  return {
    at: latest.at,
    outcome: latest.outcome,
    summary: latest.summary,
    consecutiveFailures,
  };
}
