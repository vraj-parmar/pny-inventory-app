import type { CellValue, SheetTab } from "@/lib/google-sheets";
import { SheetsError, writeTabs } from "@/lib/google-sheets";
import { writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { today as todayInParis } from "@/lib/dates";
import { ServiceError } from "@/lib/errors";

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
 *  - **Phone numbers.** Mirroring them into a spreadsheet every fifteen minutes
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
 * every fifteen minutes is roughly 200,000 cells of API traffic to reproduce an
 * identical tab, and it is the one thing likely to push a cron run past its
 * function timeout. So it is rewritten only when the row count or the most
 * recent edit has moved.
 */
async function peopleChanged(): Promise<{ changed: boolean; signature: string }> {
  const [count, latest] = await Promise.all([
    db.person.count(),
    db.person.aggregate({ _max: { updatedAt: true } }),
  ]);

  const signature = `${count}:${latest._max.updatedAt?.toISOString() ?? "never"}`;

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
} as const;

/**
 * The canonical left-to-right order, asserted on every sync.
 *
 * Listed explicitly rather than derived from `TAB`'s key order, so changing the
 * order is a deliberate edit to this line and not a side effect of moving a
 * property around.
 */
export const MANAGED_TAB_ORDER: readonly string[] = [
  TAB.start,
  TAB.whoHasWhat,
  TAB.onTheShelf,
  TAB.whoIsWho,
  TAB.today,
  TAB.awaiting,
  TAB.groups,
  TAB.damage,
  TAB.meta,
];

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
      ["Refreshes", "Every 15 minutes while the app is running"],
      ["", ""],
      ["IF THE APP IS DOWN", ""],
      ["1", `Find who has what on the "${TAB.whoHasWhat}" tab. Use the filter on the SID column.`],
      ["2", `Check what should be on the shelf on "${TAB.onTheShelf}". It is in walking order: rack, then row, then box.`],
      ["3", `Confirm who someone is on "${TAB.whoIsWho}".`],
      ["4", "Record new check-outs and returns ON PAPER. Do not type them here."],
      ["5", "When the app is back, re-enter the paper records, then run Reconciliation from the Admin screen."],
      ["", ""],
      ["THINGS TO KNOW", ""],
      ["This is a copy", "Anything you type in this file is ignored. It is overwritten on the next sync and never read back into the app."],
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
  const cutoff = new Date(`${today}T00:00:00`);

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
    select: { sid: true, firstName: true, surname: true, gender: true },
    orderBy: [{ surname: "asc" }, { firstName: "asc" }],
  });

  return {
    name: TAB.whoIsWho,
    columns: ["SID", "Name", "First name", "Surname", "Gents/Ladies"],
    rows: people.map((person) => [
      person.sid,
      // Full name first so a filter on one column finds "Nikhil Patel".
      `${person.firstName} ${person.surname}`.trim(),
      person.firstName,
      person.surname,
      person.gender === "GENTS" ? "Gents" : "Ladies",
    ]),
  };
}

async function todayTab(): Promise<SheetTab> {
  const today = todayInParis();
  const start = new Date(`${today}T00:00:00`);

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
export async function runBackup(): Promise<BackupResult> {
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
    await writeTabs(spreadsheetId, [...tabs, meta], MANAGED_TAB_ORDER);

    const result: BackupResult = {
      tabs: tabs.map((tab) => ({ name: tab.name, rows: tab.rows.length })),
      durationMs: Date.now() - started,
      skippedPeople: !changed,
    };

    await writeAudit(db, {
      action: "BACKUP_SYNCED",
      outcome: "SUCCESS",
      summary: `Mirrored ${tabs.length} tab(s) to the backup Sheet in ${result.durationMs}ms`,
      data: {
        tabs: result.tabs,
        durationMs: result.durationMs,
        skippedPeople: result.skippedPeople,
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
      summary: `Backup FAILED: ${message}`,
      // The previous signature is not carried forward, so the next successful
      // run rewrites People rather than trusting a sync that never landed.
      data: { error: message },
    });

    throw error;
  }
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
