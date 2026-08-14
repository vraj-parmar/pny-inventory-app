import type { ItemType } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { toDbDate } from "@/lib/dates";
import type { CatalogueRowPlan, ExistingItem } from "@/lib/import/catalogue";
import { deriveShipments, planCatalogueImport } from "@/lib/import/catalogue";
import type { DirectoryRowPlan, ExistingPerson, ImportPlan } from "@/lib/import/directory";
import { planDirectoryImport } from "@/lib/import/directory";
import { parseUpload } from "@/lib/import/sheet";
import { requireCapability } from "@/lib/service";
import { auditedTransaction } from "@/lib/tx";

/**
 * Directory and catalogue import (FR-110 to FR-112).
 *
 * Dry run first, always. The preview is produced by the same planner the apply
 * step executes, so what you see is what happens.
 *
 * All-or-nothing: one transaction. A half-imported directory is worse than no
 * import, because nobody can tell which half is missing.
 */

export type DirectoryPlan = ImportPlan<DirectoryRowPlan>;
export type CataloguePlan = ImportPlan<CatalogueRowPlan>;

/** Writes are chunked so one enormous statement cannot stall the transaction. */
const CHUNK = 500;

/** Imports can legitimately take minutes; the desk default of 15s is far too short. */
const IMPORT_TIMEOUT_MS = 120_000;

function chunk<T>(items: T[], size = CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

// ---------------------------------------------------------------------------
// Directory
// ---------------------------------------------------------------------------

async function loadExistingPeople(sids: string[]): Promise<Map<string, ExistingPerson>> {
  const map = new Map<string, ExistingPerson>();

  for (const batch of chunk(sids, 2000)) {
    const people = await db.person.findMany({
      where: { sid: { in: batch } },
      select: {
        id: true,
        sid: true,
        firstName: true,
        surname: true,
        gender: true,
        contact: { select: { phone: true } },
      },
    });
    for (const person of people) {
      map.set(person.sid, {
        id: person.id,
        sid: person.sid,
        firstName: person.firstName,
        surname: person.surname,
        gender: person.gender,
        phone: person.contact?.phone ?? null,
      });
    }
  }

  return map;
}

export async function previewDirectoryImport(file: File): Promise<DirectoryPlan> {
  await requireCapability("import.run");

  const sheet = await parseUpload(file, "directory");
  // Read every SID mentioned, so "create vs update" is decided against reality.
  const sids = sheet.rows
    .map((row) => row.cells["sid"] ?? row.cells["memberid"] ?? "")
    .filter((sid) => sid !== "");

  return planDirectoryImport(sheet, await loadExistingPeople(sids));
}

export interface ApplyResult {
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
}

export async function applyDirectoryImport(
  file: File,
  fileName: string,
): Promise<ApplyResult> {
  const actor = await requireCapability("import.run");

  const sheet = await parseUpload(file, "directory");
  const sids = sheet.rows
    .map((row) => row.cells["sid"] ?? row.cells["memberid"] ?? "")
    .filter((sid) => sid !== "");
  const existing = await loadExistingPeople(sids);
  const plan = planDirectoryImport(sheet, existing);

  if (plan.errors.length > 0) {
    // Refusing here is the point of the dry run: a file with errors must never
    // be half-applied.
    throw new Error(
      `Import has ${plan.errors.length} error(s) and was not applied. Fix them and try again.`,
    );
  }

  const toCreate = plan.rows.filter((row) => row.action === "create");
  const toUpdate = plan.rows.filter((row) => row.action === "update");

  return auditedTransaction(
    actor,
    async (tx) => {
      const now = new Date();

      for (const batch of chunk(toCreate)) {
        await tx.person.createMany({
          data: batch.map((row) => ({
            sid: row.sid,
            firstName: row.firstName,
            surname: row.surname,
            gender: row.gender,
            importedAt: now,
          })),
          skipDuplicates: true,
        });
      }

      // Sequential, NOT Promise.all: a transaction is a single connection,
      // and concurrent queries on one connection interleave unpredictably
      // (and are removed outright in pg@9). Chunking still bounds memory.
      for (const batch of chunk(toUpdate)) {
        for (const row of batch) {
          await tx.person.update({
            where: { sid: row.sid },
            data: {
              firstName: row.firstName,
              surname: row.surname,
              gender: row.gender,
              importedAt: now,
            },
          });
        }
      }

      // Contacts need person ids, including for rows just created.
      const withPhone = plan.rows.filter((row) => row.phone !== null);
      if (withPhone.length > 0) {
        const ids = new Map<string, string>();
        for (const batch of chunk(withPhone.map((r) => r.sid), 2000)) {
          const people = await tx.person.findMany({
            where: { sid: { in: batch } },
            select: { id: true, sid: true },
          });
          for (const person of people) ids.set(person.sid, person.id);
        }

        for (const batch of chunk(withPhone)) {
          for (const row of batch) {
            const personId = ids.get(row.sid);
            if (!personId || !row.phone) continue;
            await tx.personContact.upsert({
              where: { personId },
              create: { personId, phone: row.phone },
              update: { phone: row.phone },
            });
          }
        }
      }

      // Rows without a phone always get a contact row, so `hasPhone` is a
      // simple non-null check rather than a missing-row check.
      const withoutContact = plan.rows.filter((row) => row.phone === null);
      if (withoutContact.length > 0) {
        const ids = new Map<string, string>();
        for (const batch of chunk(withoutContact.map((r) => r.sid), 2000)) {
          const people = await tx.person.findMany({
            where: { sid: { in: batch }, contact: { is: null } },
            select: { id: true, sid: true },
          });
          for (const person of people) ids.set(person.sid, person.id);
        }
        for (const batch of chunk([...ids.values()])) {
          await tx.personContact.createMany({
            data: batch.map((personId) => ({ personId })),
            skipDuplicates: true,
          });
        }
      }

      const result: ApplyResult = {
        created: toCreate.length,
        updated: toUpdate.length,
        unchanged: plan.counts.unchanged,
        skipped: 0,
      };

      return {
        result,
        audit: {
          action: "IMPORT_RUN",
          entityType: "Person",
          summary: `Directory import from "${fileName}": ${result.created} created, ${result.updated} updated, ${result.unchanged} unchanged`,
          // Counts and warnings only — never names or phone numbers.
          data: { kind: "directory", fileName, ...result, warnings: plan.warnings },
        },
      };
    },
    { timeoutMs: IMPORT_TIMEOUT_MS },
  );
}

// ---------------------------------------------------------------------------
// Catalogue
// ---------------------------------------------------------------------------

async function loadExistingItems(codes: string[]): Promise<Map<string, ExistingItem>> {
  const map = new Map<string, ExistingItem>();

  for (const batch of chunk(codes, 2000)) {
    const items = await db.item.findMany({
      where: { code: { in: batch } },
      select: {
        id: true,
        code: true,
        type: true,
        seq: true,
        name: true,
        category: true,
        totalQty: true,
        origin: true,
        rack: true,
        rowLetter: true,
        box: true,
        damagedQty: true,
        lostQty: true,
        checkoutLines: {
          where: { transaction: { status: { in: ["AWAITING_HANDOVER", "COMPLETED"] } } },
          select: { qty: true, verifiedReturnedQty: true },
        },
      },
    });

    for (const item of items) {
      const onLoan = item.checkoutLines.reduce(
        (sum, line) => sum + line.qty - line.verifiedReturnedQty,
        0,
      );
      map.set(item.code, {
        id: item.id,
        code: item.code,
        type: item.type,
        seq: item.seq,
        name: item.name,
        category: item.category,
        totalQty: item.totalQty,
        origin: item.origin,
        rack: item.rack,
        rowLetter: item.rowLetter,
        box: item.box,
        committedQty: onLoan + item.damagedQty + item.lostQty,
      });
    }
  }

  return map;
}

async function maxSeqByType(): Promise<Record<ItemType, number>> {
  const rows = await db.item.groupBy({ by: ["type"], _max: { seq: true } });
  const result: Record<ItemType, number> = { PROP: 0, COSTUME: 0 };
  for (const row of rows) result[row.type] = row._max.seq ?? 0;
  return result;
}

/** Codes the file refers to, so create-vs-update is decided against reality. */
function codesIn(sheetRows: Array<{ cells: Record<string, string> }>): string[] {
  return sheetRows
    .map((row) => row.cells["code"] ?? row.cells["itemcode"] ?? row.cells["id"] ?? "")
    .filter((code) => code !== "");
}

export async function previewCatalogueImport(file: File): Promise<CataloguePlan> {
  await requireCapability("import.run");

  const sheet = await parseUpload(file, "catalogue");
  const [existing, maxSeq] = await Promise.all([
    loadExistingItems(codesIn(sheet.rows)),
    maxSeqByType(),
  ]);

  return planCatalogueImport(sheet, existing, maxSeq);
}

export async function applyCatalogueImport(
  file: File,
  fileName: string,
): Promise<ApplyResult> {
  const actor = await requireCapability("import.run");

  const sheet = await parseUpload(file, "catalogue");
  const [existing, maxSeq] = await Promise.all([
    loadExistingItems(codesIn(sheet.rows)),
    maxSeqByType(),
  ]);
  const plan = planCatalogueImport(sheet, existing, maxSeq);

  if (plan.errors.length > 0) {
    throw new Error(
      `Import has ${plan.errors.length} error(s) and was not applied. Fix them and try again.`,
    );
  }

  const toCreate = plan.rows.filter((row) => row.action === "create");
  const toUpdate = plan.rows.filter((row) => row.action === "update");

  return auditedTransaction(
    actor,
    async (tx) => {
      for (const batch of chunk(toCreate)) {
        await tx.item.createMany({
          data: batch.map((row) => ({
            code: row.code,
            type: row.type,
            seq: row.seq,
            name: row.name,
            category: row.category,
            description: row.description,
            totalQty: row.totalQty,
            origin: row.origin,
            rack: row.rack,
            rowLetter: row.rowLetter,
            box: row.box,
          })),
          skipDuplicates: true,
        });
      }

      // Sequential — see the note in applyDirectoryImport.
      for (const batch of chunk(toUpdate)) {
        for (const row of batch) {
          await tx.item.update({
            where: { code: row.code },
            data: {
              name: row.name,
              category: row.category,
              description: row.description,
              totalQty: row.totalQty,
              origin: row.origin,
              rack: row.rack,
              rowLetter: row.rowLetter,
              box: row.box,
            },
          });
        }
      }

      /**
       * Containers. Items sharing a route and a departure date travel
       * together, so each group becomes one Shipment with its manifest.
       *
       * Matched on `reference`, so re-importing an updated file keeps the same
       * container rather than creating a second one. A container that has
       * already been RECEIVED is left alone — receiving is terminal, and
       * rewriting its manifest afterwards would silently alter tent stock.
       */
      const quantities = new Map(plan.rows.map((row) => [row.code, row.totalQty]));
      const containers = deriveShipments(plan.rows, quantities);
      let shipmentsCreated = 0;

      for (const container of containers) {
        const existingShipment = await tx.shipment.findFirst({
          where: { reference: container.reference },
          select: { id: true, status: true },
        });
        if (existingShipment?.status === "RECEIVED") continue;

        const data = {
          reference: container.reference,
          mode: "CONTAINER" as const,
          leg: container.leg,
          origin: container.origin,
          destination: "PARIS" as const,
          plannedDepartureDate: container.departureDate
            ? toDbDate(container.departureDate)
            : null,
          plannedArrivalDate: container.arrivalDate
            ? toDbDate(container.arrivalDate)
            : null,
          ...(container.allDispatched ? { status: "DEPARTED" as const } : {}),
        };

        const shipment = existingShipment
          ? await tx.shipment.update({ where: { id: existingShipment.id }, data, select: { id: true } })
          : await tx.shipment.create({ data, select: { id: true } });
        if (!existingShipment) shipmentsCreated++;

        const items = await tx.item.findMany({
          where: { code: { in: container.itemCodes } },
          select: { id: true, code: true, totalQty: true },
        });
        for (const item of items) {
          await tx.shipmentLine.upsert({
            where: { shipmentId_itemId: { shipmentId: shipment.id, itemId: item.id } },
            create: { shipmentId: shipment.id, itemId: item.id, expectedQty: item.totalQty },
            update: { expectedQty: item.totalQty },
          });
        }
      }

      const result: ApplyResult = {
        created: toCreate.length,
        updated: toUpdate.length,
        unchanged: plan.counts.unchanged,
        skipped: shipmentsCreated,
      };

      return {
        result,
        audit: {
          action: "IMPORT_RUN",
          entityType: "Item",
          summary: `Catalogue import from "${fileName}": ${result.created} created, ${result.updated} updated, ${result.unchanged} unchanged`,
          data: { kind: "catalogue", fileName, ...result, warnings: plan.warnings },
        },
      };
    },
    { timeoutMs: IMPORT_TIMEOUT_MS },
  );
}
