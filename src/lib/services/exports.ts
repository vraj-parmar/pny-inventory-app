import type { Gender } from "@/generated/prisma/client";
import type { Capability } from "@/lib/capabilities";
import { visibleGenders } from "@/lib/capabilities";
import { db } from "@/lib/db";
import {
  endOfDayInParis,
  startOfDayInParis,
  toDbDate,
  today as todayInParis,
} from "@/lib/dates";
import { ServiceError } from "@/lib/errors";
import { requireCapability } from "@/lib/service";
import type { Actor } from "@/lib/service";
import { auditedTransaction } from "@/lib/tx";

/**
 * XLSX exports (FR-42, FR-64, FR-114, docs/17-backup-and-exports.md).
 *
 * Three rules hold across every export here:
 *
 *  1. **Gender scope is applied in the QUERY.** A scoped volunteer's export
 *     cannot contain a row they could not have seen on screen — a spreadsheet
 *     is exactly where an out-of-scope row would go unnoticed.
 *  2. **No phone numbers, except the contact export.** That one is owner-only
 *     and audited with the filters used, because bulk extraction of contact
 *     details should be a decision rather than a convenience.
 *  3. **Every generation writes an audit row.** The file leaves the building;
 *     the record of who took it does not.
 */

export const EXPORT_KINDS = [
  "inventory",
  "outstanding",
  "overdue",
  "damage-loss",
  "transactions",
  "groups",
  "contact",
  "audit",
  "backup",
] as const;

export type ExportKind = (typeof EXPORT_KINDS)[number];

interface ExportSpec {
  label: string;
  capability: Capability;
  description: string;
  /** True only for the contact export. Drives the extra warning in the UI. */
  containsPhones?: boolean;
}

export const EXPORTS: Record<ExportKind, ExportSpec> = {
  inventory: {
    label: "Inventory",
    capability: "item.view",
    description: "Every item with quantities and tent location.",
  },
  outstanding: {
    label: "Outstanding loans",
    capability: "overdue.view",
    description: "Who has what right now, with due dates. Still owed, never gross.",
  },
  overdue: {
    label: "Overdue",
    capability: "overdue.export",
    description: "Only what is past its due date, with days overdue.",
  },
  "damage-loss": {
    label: "Damage and loss",
    capability: "export.damageLoss",
    description: "One row per damaged or lost return line, with who returned it.",
  },
  transactions: {
    label: "Transactions",
    capability: "item.view",
    description: "Check-outs and check-ins over a date range.",
  },
  groups: {
    label: "Group plans",
    capability: "group.manage",
    description: "Planned against packed, per group and item.",
  },
  contact: {
    label: "Contact details",
    capability: "export.contact",
    description:
      "SID, name and phone number. Owner only. Once downloaded the app cannot recall it.",
    containsPhones: true,
  },
  audit: {
    label: "Audit log",
    capability: "audit.view",
    description: "Audit entries, most recent first.",
  },
  backup: {
    label: "Full backup workbook",
    capability: "backup.runNow",
    description:
      "Every tab from the backup Sheet in one Excel file — outstanding, items, people, today, awaiting checks, groups, damage. Take one before the event and keep it offline.",
  },
};

export interface ExportFilters {
  from?: string;
  to?: string;
}

interface Sheet {
  name: string;
  columns: string[];
  rows: Array<Array<string | number | null>>;
  /** Instructions rather than records — no filter, wide wrapped column. */
  prose?: boolean;
}

/** Builds the workbook. Imported lazily — exceljs is large. */
async function toWorkbook(sheets: Sheet[]): Promise<Buffer> {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  workbook.created = new Date();

  for (const sheet of sheets) {
    const worksheet = workbook.addWorksheet(sheet.name);
    worksheet.addRow(sheet.columns);

    /**
     * Header styling, a frozen row and a filter on every sheet.
     *
     * These files get opened by someone looking for one row among thousands,
     * often on a laptop in a tent. A filter and a header that stays put are the
     * difference between usable and technically-correct.
     */
    const header = worksheet.getRow(1);
    header.font = { bold: true, color: { argb: "FFFFFFFF" } };
    header.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF2A3648" },
    };
    header.alignment = { vertical: "middle" };
    worksheet.views = [{ state: "frozen", ySplit: 1 }];

    if (sheet.rows.length > 0 && !sheet.prose) {
      worksheet.autoFilter = {
        from: { row: 1, column: 1 },
        to: { row: 1, column: sheet.columns.length },
      };
    }

    for (const row of sheet.rows) worksheet.addRow(row);

    if (sheet.prose) {
      worksheet.getColumn(1).width = 26;
      worksheet.getColumn(2).width = 96;
      worksheet.getColumn(2).alignment = { wrapText: true, vertical: "top" };
    } else {
      sheet.columns.forEach((column, index) => {
        const width = Math.max(
          column.length + 2,
          ...sheet.rows.map((row) => String(row[index] ?? "").length + 2),
        );
        worksheet.getColumn(index + 1).width = Math.min(Math.max(width, 10), 50);
      });
    }
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

function dateRange(filters: ExportFilters): { gte?: Date; lt?: Date } | undefined {
  if (!filters.from && !filters.to) return undefined;
  return {
    ...(filters.from ? { gte: startOfDayInParis(filters.from) } : {}),
    ...(filters.to ? { lt: endOfDayInParis(filters.to) } : {}),
  };
}

function isoDate(value: Date | null): string {
  return value ? value.toISOString().slice(0, 10) : "";
}

export interface ExportResult {
  filename: string;
  buffer: Buffer;
  rowCount: number;
}

/**
 * Generates an export.
 *
 * The audit row is written in the same transaction as nothing else — there is
 * no mutation here — but through the same helper, so an export can never be
 * generated without the record of it existing.
 */
export async function generateExport(
  kind: ExportKind,
  filters: ExportFilters = {},
): Promise<ExportResult> {
  const spec = EXPORTS[kind];
  if (!spec) throw new ServiceError("NOT_FOUND", "No such export.");

  const actor = await requireCapability(spec.capability);
  const sheets = await build(kind, actor, filters);
  const rowCount = sheets.reduce((sum, sheet) => sum + sheet.rows.length, 0);
  const buffer = await toWorkbook(sheets);

  const stamp = todayInParis();
  const filename = `pny-${kind}-${stamp}.xlsx`;

  await auditedTransaction(actor, async () => ({
    result: undefined,
    audit: {
      action: "EXPORT_GENERATED",
      entityType: "Export",
      entityId: kind,
      summary: `Exported ${spec.label} — ${rowCount} row(s)`,
      data: {
        kind,
        rowCount,
        ...(filters.from ? { from: filters.from } : {}),
        ...(filters.to ? { to: filters.to } : {}),
        // Recorded explicitly so the audit says plainly that numbers left.
        ...(spec.containsPhones ? { includedPhoneNumbers: true } : {}),
      },
    },
  }));

  return { filename, buffer, rowCount };
}

async function build(
  kind: ExportKind,
  actor: Actor,
  filters: ExportFilters,
): Promise<Sheet[]> {
  const genders = visibleGenders(actor.genderScope);

  switch (kind) {
    case "inventory":
      return [await inventorySheet()];
    case "outstanding":
      return [await outstandingSheet(genders, false)];
    case "overdue":
      return [await outstandingSheet(genders, true)];
    case "damage-loss":
      return [await damageLossSheet(genders, filters)];
    case "transactions":
      return [await transactionsSheet(genders, filters)];
    case "groups":
      return [await groupsSheet(genders)];
    case "contact":
      return [await contactSheet(genders)];
    case "audit":
      return [await auditSheet(filters)];
    case "backup": {
      /**
       * The offline twin of the Sheet mirror, built from the SAME tab
       * definitions — so the workbook and the Sheet cannot disagree about what
       * "the backup" contains. Google being unavailable is a real failure mode
       * too, and it is the one the Sheet cannot protect against.
       */
      const { buildBackupTabs } = await import("@/lib/services/backup");
      const tabs = await buildBackupTabs();
      return tabs.map((tab) => ({
        name: tab.name,
        columns: tab.columns,
        rows: tab.rows,
        ...(tab.prose ? { prose: true } : {}),
      }));
    }
  }
}

async function inventorySheet(): Promise<Sheet> {
  const { listItems } = await import("@/lib/services/items");
  const items = await listItems({ sort: "location" });

  return {
    name: "Inventory",
    columns: [
      // No "awaiting EoD" column: that view is per person AND item, never per
      // item alone. A column here would be a fourth quantity view by accident.
      "Code", "Name", "Type", "Category", "Total", "Available",
      "On loan", "Damaged", "Lost",
      "Rack", "Row", "Box", "Origin",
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
      item.rack,
      item.rowLetter ?? "",
      item.box,
      item.origin,
    ]),
  };
}

/**
 * Outstanding loans, and the overdue subset.
 *
 * `stillOwed` throughout — NEVER gross. v1 showed gross on a return list and
 * told people they owed items they had already handed back.
 */
async function outstandingSheet(
  genders: Gender[],
  overdueOnly: boolean,
): Promise<Sheet> {
  const today = todayInParis();

  const rows = await db.$queryRaw<
    Array<{
      sid: string;
      firstName: string;
      surname: string;
      code: string;
      name: string;
      stillOwed: number;
      awaitingEod: number;
      dueDate: Date;
      rack: number | null;
      rowLetter: string | null;
      box: number | null;
    }>
  >`
    SELECT p.sid, p."firstName", p.surname,
           i.code, i.name,
           SUM(cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty")::int AS "stillOwed",
           SUM(cl."pendingReturnedQty")::int AS "awaitingEod",
           MIN(cl."expectedReturnDate") AS "dueDate",
           i.rack, i."rowLetter", i.box
    FROM "CheckoutLine" cl
    JOIN "CheckoutTransaction" ct ON ct.id = cl."transactionId"
    JOIN "Person" p ON p.id = cl."personId"
    JOIN "Item" i ON i.id = cl."itemId"
    WHERE ct.status IN ('AWAITING_HANDOVER', 'COMPLETED')
      AND cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty" > 0
      AND p.gender::text = ANY(${genders})
    GROUP BY p.sid, p."firstName", p.surname, i.code, i.name, i.rack, i."rowLetter", i.box
    ORDER BY MIN(cl."expectedReturnDate") ASC, p.sid ASC
  `;

  // `expectedReturnDate` is a `date` column, so this compares against UTC
  // midnight — NOT the Paris instant used for timestamps above.
  const cutoff = toDbDate(today);
  /**
   * The overdue subset is filtered HERE rather than in a conditional HAVING.
   * One query with a branch in its SQL is a query nobody can read, and the
   * outstanding set is hundreds of rows, not millions.
   */
  const selected = overdueOnly ? rows.filter((row) => row.dueDate < cutoff) : rows;

  return {
    name: overdueOnly ? "Overdue" : "Outstanding",
    columns: [
      "SID", "First name", "Surname", "Item code", "Item name",
      "Still owed", "Awaiting EoD", "Due date", "Days overdue", "Location",
    ],
    rows: selected.map((row) => {
      const due = isoDate(row.dueDate);
      const daysOverdue = Math.max(
        0,
        Math.floor(
          (cutoff.getTime() - row.dueDate.getTime()) / 86_400_000,
        ),
      );
      return [
        row.sid,
        row.firstName,
        row.surname,
        row.code,
        row.name,
        row.stillOwed,
        row.awaitingEod,
        due,
        daysOverdue,
        composeLocation(row.rack, row.rowLetter, row.box),
      ];
    }),
  };
}

function composeLocation(
  rack: number | null,
  rowLetter: string | null,
  box: number | null,
): string {
  // Composed here, never stored. A v1 sheet formula went stale and lied about
  // 76 rows.
  const parts: string[] = [];
  if (rack !== null) parts.push(`Rack ${rack}`);
  if (rowLetter) parts.push(`Row ${rowLetter}`);
  if (box !== null) parts.push(`Box ${box}`);
  return parts.join(" · ");
}

/** The damage and loss export (FR-42) — first-class, not a filter on returns. */
async function damageLossSheet(
  genders: Gender[],
  filters: ExportFilters,
): Promise<Sheet> {
  const range = dateRange(filters);

  const lines = await db.returnLine.findMany({
    where: {
      condition: { in: ["DAMAGED", "LOST"] },
      returnTransaction: {
        ...(range ? { createdAt: range } : {}),
        person: { gender: { in: genders } },
      },
    },
    select: {
      qty: true,
      condition: true,
      note: true,
      eodStatus: true,
      item: { select: { code: true, name: true } },
      returnTransaction: {
        select: {
          createdAt: true,
          person: { select: { sid: true, firstName: true, surname: true } },
          returnedBy: { select: { sid: true } },
          performedBy: { select: { email: true, name: true } },
        },
      },
    },
    orderBy: { returnTransaction: { createdAt: "desc" } },
  });

  return {
    name: "Damage and loss",
    columns: [
      "Date", "Item code", "Item name", "Condition", "Quantity",
      "Loan owner SID", "Loan owner name", "Returned by SID",
      "Note", "Volunteer", "EoD status",
    ],
    rows: lines.map((line) => [
      isoDate(line.returnTransaction.createdAt),
      line.item.code,
      line.item.name,
      line.condition,
      line.qty,
      line.returnTransaction.person.sid,
      `${line.returnTransaction.person.firstName} ${line.returnTransaction.person.surname}`.trim(),
      // Blank means they returned it themselves.
      line.returnTransaction.returnedBy?.sid ?? "",
      line.note ?? "",
      line.returnTransaction.performedBy?.name ?? line.returnTransaction.performedBy?.email ?? "",
      line.eodStatus,
    ]),
  };
}

async function transactionsSheet(
  genders: Gender[],
  filters: ExportFilters,
): Promise<Sheet> {
  const range = dateRange(filters);

  const [checkouts, checkins] = await Promise.all([
    db.checkoutLine.findMany({
      where: {
        transaction: {
          ...(range ? { createdAt: range } : {}),
          person: { gender: { in: genders } },
        },
      },
      select: {
        qty: true,
        expectedReturnDate: true,
        item: { select: { code: true, name: true } },
        person: { select: { sid: true, firstName: true, surname: true } },
        transaction: {
          select: {
            createdAt: true,
            status: true,
            performedBy: { select: { email: true, name: true } },
            group: { select: { name: true } },
          },
        },
      },
      orderBy: { transaction: { createdAt: "desc" } },
    }),
    db.returnLine.findMany({
      where: {
        returnTransaction: {
          ...(range ? { createdAt: range } : {}),
          person: { gender: { in: genders } },
        },
      },
      select: {
        qty: true,
        condition: true,
        eodStatus: true,
        item: { select: { code: true, name: true } },
        returnTransaction: {
          select: {
            createdAt: true,
            person: { select: { sid: true, firstName: true, surname: true } },
            performedBy: { select: { email: true, name: true } },
          },
        },
      },
      orderBy: { returnTransaction: { createdAt: "desc" } },
    }),
  ]);

  const rows: Array<Array<string | number | null>> = [
    ...checkouts.map((line) => [
      isoDate(line.transaction.createdAt),
      "CHECK-OUT",
      line.person.sid,
      `${line.person.firstName} ${line.person.surname}`.trim(),
      line.item.code,
      line.item.name,
      line.qty,
      isoDate(line.expectedReturnDate),
      "",
      line.transaction.status,
      line.transaction.group?.name ?? "",
      line.transaction.performedBy?.name ?? line.transaction.performedBy?.email ?? "",
    ]),
    ...checkins.map((line) => [
      isoDate(line.returnTransaction.createdAt),
      "CHECK-IN",
      line.returnTransaction.person.sid,
      `${line.returnTransaction.person.firstName} ${line.returnTransaction.person.surname}`.trim(),
      line.item.code,
      line.item.name,
      line.qty,
      "",
      line.condition,
      line.eodStatus,
      "",
      line.returnTransaction.performedBy?.name ?? line.returnTransaction.performedBy?.email ?? "",
    ]),
  ].sort((a, b) => String(b[0]).localeCompare(String(a[0])));

  return {
    name: "Transactions",
    columns: [
      "Date", "Type", "SID", "Name", "Item code", "Item name", "Quantity",
      "Due date", "Condition", "Status", "Group", "Volunteer",
    ],
    rows,
  };
}

async function groupsSheet(genders: Gender[]): Promise<Sheet> {
  const groups = await db.group.findMany({
    where: { gender: { in: genders } },
    select: {
      name: true,
      gender: true,
      isPacked: true,
      leadPerson: { select: { sid: true, firstName: true, surname: true } },
      allocations: {
        select: {
          plannedQty: true,
          packedQty: true,
          item: { select: { code: true, name: true, rack: true, rowLetter: true, box: true } },
        },
      },
    },
    orderBy: { name: "asc" },
  });

  const rows: Array<Array<string | number | null>> = [];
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
        allocation.packedQty === null
          ? "Not packed"
          : allocation.packedQty === allocation.plannedQty
            ? "Matches plan"
            : "Differs from plan",
        group.isPacked ? "Yes" : "No",
        composeLocation(allocation.item.rack, allocation.item.rowLetter, allocation.item.box),
      ]);
    }
  }

  return {
    name: "Group plans",
    columns: [
      "Group", "Gender", "Lead SID", "Lead name", "Item code", "Item name",
      "Planned", "Packed", "Packing status", "Group packed", "Location",
    ],
    rows,
  };
}

/**
 * The ONE export carrying phone numbers. Owner-only via `export.contact`.
 *
 * Deliberately more friction than revealing numbers one at a time: bulk
 * extraction should be a decision, not a convenience. Once downloaded the app
 * cannot recall it, and the runbook says so plainly.
 */
async function contactSheet(genders: Gender[]): Promise<Sheet> {
  const people = await db.person.findMany({
    where: { gender: { in: genders }, contact: { phone: { not: null } } },
    select: {
      sid: true,
      firstName: true,
      surname: true,
      gender: true,
      contact: { select: { phone: true } },
    },
    orderBy: [{ surname: "asc" }, { firstName: "asc" }],
  });

  return {
    name: "Contact details",
    columns: ["SID", "First name", "Surname", "Gender", "Phone"],
    rows: people.map((person) => [
      person.sid,
      person.firstName,
      person.surname,
      person.gender,
      person.contact?.phone ?? "",
    ]),
  };
}

async function auditSheet(filters: ExportFilters): Promise<Sheet> {
  const range = dateRange(filters);

  const entries = await db.auditLog.findMany({
    ...(range ? { where: { at: range } } : {}),
    orderBy: { id: "desc" },
    take: 50_000,
  });

  return {
    name: "Audit",
    columns: [
      "Time", "Actor", "Action", "Outcome", "Entity type", "Entity id",
      "Subject SID", "Summary", "Data",
    ],
    rows: entries.map((entry) => [
      entry.at.toISOString(),
      entry.actorEmail ?? "",
      entry.action,
      entry.outcome,
      entry.entityType ?? "",
      entry.entityId ?? "",
      entry.subjectPersonSid ?? "",
      entry.summary,
      entry.data === null ? "" : JSON.stringify(entry.data),
    ]),
  };
}
