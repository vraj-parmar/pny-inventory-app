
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

      /**
       * ONE STATEMENT PER CHUNK, not one per person.
       *
       * This was a `person.update` per row, awaited. On the real directory that
       * is ~49,000 sequential round trips for the updates alone, and as many
       * again below for the contacts — comfortably the largest compute event
       * this database has ever seen, and around two minutes of pinned CPU on a
       * provider that bills by the second.
       *
       * The comment that used to sit here was half right. `Promise.all` IS
       * wrong: a transaction is one connection, and concurrent queries on it
       * interleave unpredictably. But the answer to "too many round trips" was
       * never concurrency — it is not making the round trips. One
       * `UPDATE … FROM UNNEST(…)` per chunk does the same work in about a
       * hundred statements instead of forty-nine thousand.
       *
       * It is also a reliability fix. The whole import runs in ONE transaction
       * with a 120-second timeout, so at two minutes it was one slow network
       * moment from rolling the entire thing back — and Q-08 means these files
       * get re-imported as corrections arrive.
       *
       * UNNEST rather than VALUES because the parameter count stays at four
       * regardless of chunk size; a VALUES list of 500 rows would be 2,000
       * placeholders and runs into the protocol's 65,535 parameter ceiling on a
       * larger chunk.
       */
      for (const batch of chunk(toUpdate)) {
        await tx.$executeRaw`
          UPDATE "Person" p
          SET "firstName"  = v."firstName",
              surname      = v.surname,
              gender       = v.gender::"Gender",
              "importedAt" = ${now}
          FROM UNNEST(
            ${batch.map((r) => r.sid)}::text[],
            ${batch.map((r) => r.firstName)}::text[],
            ${batch.map((r) => r.surname)}::text[],
            ${batch.map((r) => r.gender)}::text[]
          ) AS v(sid, "firstName", surname, gender)
          WHERE p.sid = v.sid
        `;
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

        /**
         * The same set-based shape as the update above: one INSERT … ON
         * CONFLICT per chunk instead of an upsert per person.
         *
         * `personId` carries the unique constraint, so the conflict target is
         * the natural one and no read-then-write race exists — Postgres decides
         * insert-or-update per row inside the statement.
         */
        const pairs = withPhone
          .map((row) => ({ personId: ids.get(row.sid), phone: row.phone }))
          .filter((p): p is { personId: string; phone: string } =>
            Boolean(p.personId && p.phone),
          );

        for (const batch of chunk(pairs)) {
          await tx.$executeRaw`
            INSERT INTO "PersonContact" ("personId", phone, "updatedAt")
            SELECT v."personId", v.phone, ${now}
            FROM UNNEST(
              ${batch.map((p) => p.personId)}::text[],
              ${batch.map((p) => p.phone)}::text[]
            ) AS v("personId", phone)
            ON CONFLICT ("personId")
            DO UPDATE SET phone = EXCLUDED.phone, "updatedAt" = ${now}
          `;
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
