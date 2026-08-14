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
  options: { includePeople?: boolean } = {},
): Promise<SheetTab[]> {
  return Promise.all([
    outstandingTab(),
    itemsTab(),
    todayTab(),
    awaitingCheckTab(),
    groupsTab(),
    damageLossTab(),
    ...(options.includePeople === false ? [] : [peopleTab()]),
  ]);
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

async function outstandingTab(): Promise<SheetTab> {
  const today = todayInParis();
  const cutoff = new Date(`${today}T00:00:00`);

  const rows = await db.$queryRaw<
    Array<{
      sid: string;
      firstName: string;
      surname: string;
      code: string;
      name: string;
      stillOwed: number;
      dueDate: Date;
      rack: number | null;
      rowLetter: string | null;
      box: number | null;
    }>
  >`
    SELECT p.sid, p."firstName", p.surname, i.code, i.name,
           SUM(cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty")::int AS "stillOwed",
           MIN(cl."expectedReturnDate") AS "dueDate",
           i.rack, i."rowLetter", i.box
    FROM "CheckoutLine" cl
    JOIN "CheckoutTransaction" ct ON ct.id = cl."transactionId"
    JOIN "Person" p ON p.id = cl."personId"
    JOIN "Item" i ON i.id = cl."itemId"
    WHERE ct.status IN ('AWAITING_HANDOVER', 'COMPLETED')
      AND cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty" > 0
    GROUP BY p.sid, p."firstName", p.surname, i.code, i.name, i.rack, i."rowLetter", i.box
    ORDER BY MIN(cl."expectedReturnDate") ASC, p.sid ASC
  `;

  return {
    name: "Outstanding",
    columns: [
      "SID", "First name", "Surname", "Item code", "Item name",
      "Still owed", "Due date", "Days overdue", "Location",
    ],
    rows: rows.map((row) => [
      row.sid,
      row.firstName,
      row.surname,
      row.code,
      row.name,
      // Still owed, never gross — the number the desk must act on.
      row.stillOwed,
      isoDate(row.dueDate),
      Math.max(0, Math.floor((cutoff.getTime() - row.dueDate.getTime()) / 86_400_000)),
      composeLocation(row.rack, row.rowLetter, row.box),
    ]),
  };
}

async function itemsTab(): Promise<SheetTab> {
  const { listItems } = await import("@/lib/services/items");
  const items = await listItems({ sort: "location" });

  return {
    name: "Items",
    columns: [
      "Code", "Name", "Type", "Category", "Total", "Available",
      "On loan", "Damaged", "Lost", "Location",
    ],
    rows: items.map((item) => [
      item.code,
      item.name,
      item.type,
      item.category ?? "",
      item.totalQty,
      item.quantities.available,
      item.quantities.onLoan,
      item.damagedQty,
      item.lostQty,
      composeLocation(item.rack, item.rowLetter, item.box),
    ]),
  };
}

async function peopleTab(): Promise<SheetTab> {
  const people = await db.person.findMany({
    where: { isActive: true },
    // No contact relation selected at all — the number is absent from the
    // query, not filtered out of the result.
    select: { sid: true, firstName: true, surname: true, gender: true },
    orderBy: [{ surname: "asc" }, { firstName: "asc" }],
  });

  return {
    name: "People",
    columns: ["SID", "First name", "Surname", "Gender"],
    rows: people.map((person) => [
      person.sid,
      person.firstName,
      person.surname,
      person.gender,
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

  const rows: CellValue[][] = [
    ...checkouts.map((line): CellValue[] => [
      line.transaction.createdAt.toISOString(),
      "CHECK-OUT",
      line.person.sid,
      `${line.person.firstName} ${line.person.surname}`.trim(),
      line.item.code,
      line.item.name,
      line.qty,
      "",
      line.transaction.performedBy?.name ?? line.transaction.performedBy?.email ?? "",
    ]),
    ...returns.map((line): CellValue[] => [
      line.returnTransaction.createdAt.toISOString(),
      "CHECK-IN",
      line.returnTransaction.person.sid,
      `${line.returnTransaction.person.firstName} ${line.returnTransaction.person.surname}`.trim(),
      line.item.code,
      line.item.name,
      line.qty,
      line.condition,
      line.returnTransaction.performedBy?.name ??
        line.returnTransaction.performedBy?.email ??
        "",
    ]),
  ].sort((a, b) => String(b[0]).localeCompare(String(a[0])));

  return {
    name: "Today",
    columns: [
      "Time", "Type", "SID", "Name", "Item code", "Item name",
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
    name: "AwaitingCheck",
    columns: [
      "Item code", "Item name", "Quantity", "Condition",
      "Returned by SID", "Name", "Handed in", "Location",
    ],
    rows: lines.map((line) => [
      line.item.code,
      line.item.name,
      line.qty,
      line.condition,
      line.returnTransaction.person.sid,
      `${line.returnTransaction.person.firstName} ${line.returnTransaction.person.surname}`.trim(),
      line.createdAt.toISOString(),
      composeLocation(line.item.rack, line.item.rowLetter, line.item.box),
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
        group.gender,
        group.leadPerson.sid,
        `${group.leadPerson.firstName} ${group.leadPerson.surname}`.trim(),
        allocation.item.code,
        allocation.item.name,
        allocation.plannedQty,
        allocation.packedQty ?? "",
        group.isPacked ? "Yes" : "No",
        composeLocation(allocation.item.rack, allocation.item.rowLetter, allocation.item.box),
      ]);
    }
  }

  return {
    name: "Groups",
    columns: [
      "Group", "Gender", "Lead SID", "Lead name", "Item code", "Item name",
      "Planned", "Packed", "Group packed", "Location",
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
      returnTransaction: { select: { person: { select: { sid: true } } } },
    },
    orderBy: { createdAt: "desc" },
  });

  return {
    name: "DamageLoss",
    columns: ["Date", "Item code", "Item name", "Quantity", "Condition", "SID", "Note"],
    rows: lines.map((line) => [
      isoDate(line.createdAt),
      line.item.code,
      line.item.name,
      line.qty,
      line.condition,
      line.returnTransaction.person.sid,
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

    const tabs = await buildBackupTabs({ includePeople: changed });

    const durationMs = Date.now() - started;

    const meta: SheetTab = {
      name: "Meta",
      columns: ["Key", "Value"],
      rows: [
        ["Last sync (UTC)", new Date().toISOString()],
        ["Event date", todayInParis()],
        ["Duration (ms)", durationMs],
        ["People tab", changed ? "rewritten" : "unchanged since last sync"],
        ...tabs.map((tab): CellValue[] => [`${tab.name} rows`, tab.rows.length]),
      ],
    };

    await writeTabs(spreadsheetId, [...tabs, meta]);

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
