
import { db } from "@/lib/db";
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
