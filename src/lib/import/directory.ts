import type { Gender } from "@/generated/prisma/client";
import type { ParsedSheet } from "@/lib/import/sheet";
import { cell, hasColumn } from "@/lib/import/sheet";

/**
 * Plans a directory import (docs/spec/18-operations-runbook.md, FR-110/FR-112).
 *
 * Pure: sheet in, plan out. Nothing here touches the database, which is what
 * makes the dry run trustworthy — the preview is produced by exactly the same
 * code path that the apply step then executes.
 */

export type RowAction = "create" | "update" | "unchanged";

export interface DirectoryRowPlan {
  rowNumber: number;
  sid: string;
  firstName: string;
  surname: string;
  gender: Gender;
  phone: string | null;
  action: RowAction;
  /** Human-readable field changes, for the preview. */
  changes: string[];
  warnings: string[];
}

export interface RowError {
  rowNumber: number;
  message: string;
}

export interface ImportPlan<T> {
  rows: T[];
  errors: RowError[];
  counts: { create: number; update: number; unchanged: number; error: number };
  warnings: string[];
}

export interface ExistingPerson {
  id: string;
  sid: string;
  firstName: string;
  surname: string;
  gender: Gender;
  phone: string | null;
}

/**
 * Mandal → gender.
 *
 * The supplied directory has no gender column, but every one of its about 50,000
 * rows carries a mandal, and mandals are gender-specific. Confirmed with the
 * owner before relying on it, because getting this wrong silently flips who a
 * scoped volunteer can serve.
 *
 *   SANYUKTA MAHILA / YUVATI / KISHORI / BALIKA  → ladies
 *   SANYUKTA        / YUVAK  / KISHORE / BAL     → gents
 *
 * ORDER IS LOAD-BEARING, TWICE. Every ladies pattern is listed before the
 * gents pattern it is a superstring of:
 *
 *   "sanyukta mahila" contains "sanyukta" — testing the men's mandal first
 *   would misclassify every adult woman in the file.
 *
 *   "balika" contains "bal" — testing the boys' mandal first would misclassify
 *   every girl in the children's export, 3,307 of them, and gender is what
 *   scopes which volunteer may serve them.
 *
 * BAL and BALIKA arrived with the children's export; the original about 50,000-row
 * directory carried only the adult and youth mandals.
 */
const MANDAL_GENDER: Array<[RegExp, Gender]> = [
  [/mahila/, "LADIES"],
  [/yuvati/, "LADIES"],
  [/kishori/, "LADIES"],
  [/balika/, "LADIES"],
  [/sanyukta/, "GENTS"],
  [/yuvak/, "GENTS"],
  [/kishore/, "GENTS"],
  [/bal/, "GENTS"],
];

export function genderFromMandal(input: string): Gender | null {
  const value = input.trim().toLowerCase();
  if (value === "") return null;
  for (const [pattern, gender] of MANDAL_GENDER) {
    if (pattern.test(value)) return gender;
  }
  return null;
}

const GENDER_ALIASES: Record<string, Gender> = {
  gents: "GENTS",
  gent: "GENTS",
  male: "GENTS",
  m: "GENTS",
  men: "GENTS",
  boy: "GENTS",
  ladies: "LADIES",
  lady: "LADIES",
  female: "LADIES",
  f: "LADIES",
  women: "LADIES",
  girl: "LADIES",
};

export function parseGender(input: string): Gender | null {
  return GENDER_ALIASES[input.trim().toLowerCase().replace(/[^a-z]/g, "")] ?? null;
}

/** Column aliases, so an export does not have to match our wording exactly. */
const COLUMNS = {
  sid: ["SID", "SId", "member ID", "MemberId", "Id"],
  firstName: ["FirstName", "First Name", "Forename", "GivenName"],
  surname: ["Surname", "LastName", "Last Name", "FamilyName"],
  gender: ["Gender", "Sex"],
  mandal: ["Mandal", "Mandal Name", "Group"],
  phone: ["Phone", "ContactTel", "Mobile", "Telephone", "PhoneNumber", "Contact"],
  email: ["Email", "EmailAddress", "E-mail"],
};

export function planDirectoryImport(
  sheet: ParsedSheet,
  existing: Map<string, ExistingPerson>,
): ImportPlan<DirectoryRowPlan> {
  const rows: DirectoryRowPlan[] = [];
  const errors: RowError[] = [];
  const warnings: string[] = [];
  const seenSids = new Map<string, { rowNumber: number; signature: string }>();
  let duplicateRowsSkipped = 0;

  for (const required of ["sid", "firstName", "surname"] as const) {
    if (!hasColumn(sheet, ...COLUMNS[required])) {
      errors.push({
        rowNumber: 1,
        message: `Missing required column "${COLUMNS[required][0]}". Found: ${sheet.headers.join(", ")}`,
      });
    }
  }

  // Gender may be stated outright or derived from Mandal — one or the other.
  if (!hasColumn(sheet, ...COLUMNS.gender) && !hasColumn(sheet, ...COLUMNS.mandal)) {
    errors.push({
      rowNumber: 1,
      message: `Needs either a "Gender" column or a "Mandal" column — access scoping depends on it. Found: ${sheet.headers.join(", ")}`,
    });
  }

  const hasGenderColumn = hasColumn(sheet, ...COLUMNS.gender);
  const hasMandalColumn = hasColumn(sheet, ...COLUMNS.mandal);

  if (!hasGenderColumn && hasMandalColumn) {
    warnings.push(
      "No Gender column — gender is being derived from Mandal (Mahila/Yuvati/Kishori = ladies, Sanyukta/Yuvak/Kishore = gents).",
    );
  }

  if (!hasColumn(sheet, ...COLUMNS.phone)) {
    warnings.push(
      "No Phone column — people will be imported without contact details, and the desk will prompt for a number on first collection.",
    );
  }

  if (errors.length > 0) {
    return { rows, errors, counts: { create: 0, update: 0, unchanged: 0, error: errors.length }, warnings };
  }

  for (const row of sheet.rows) {
    const sid = cell(row, ...COLUMNS.sid);
    const firstName = cell(row, ...COLUMNS.firstName);
    const surname = cell(row, ...COLUMNS.surname);
    const genderRaw = cell(row, ...COLUMNS.gender);
    const phoneRaw = cell(row, ...COLUMNS.phone);

    if (sid === "") {
      errors.push({ rowNumber: row.rowNumber, message: "SID is blank" });
      continue;
    }

    if (firstName === "" && surname === "") {
      errors.push({ rowNumber: row.rowNumber, message: `SID ${sid} has no name` });
      continue;
    }

    const mandalRaw = cell(row, ...COLUMNS.mandal);
    const gender = parseGender(genderRaw) ?? genderFromMandal(mandalRaw);
    if (!gender) {
      // Gender is required, not cosmetic: a person without one is invisible to
      // every gender-scoped volunteer (A-01).
      errors.push({
        rowNumber: row.rowNumber,
        message:
          genderRaw === "" && mandalRaw === ""
            ? `SID ${sid} has neither Gender nor Mandal. One is required — access scoping depends on it.`
            : genderRaw !== ""
              ? `SID ${sid} has Gender "${genderRaw}", which is not recognised. Use Gents or Ladies.`
              : `SID ${sid} has Mandal "${mandalRaw}", which does not map to a gender.`,
      });
      continue;
    }

    const rowWarnings: string[] = [];
    // Stored exactly as supplied. Numbers are assumed correct at source — the
    // app does no parsing, validation or normalisation.
    const phone = phoneRaw === "" ? null : phoneRaw;

    /**
     * A real directory export repeats people — the supplied one had 74 SIDs
     * listed two or three times, every one an exact repeat.
     *
     * An identical repeat is noise: keep the first and move on. A repeat that
     * DIFFERS is two different people wearing one SID, which nothing
     * downstream can resolve, so that is still an error.
     */
    const signature = [firstName, surname, gender, phone ?? ""].join("|");
    const seen = seenSids.get(sid);
    if (seen) {
      if (seen.signature === signature) {
        duplicateRowsSkipped++;
      } else {
        errors.push({
          rowNumber: row.rowNumber,
          message: `SID ${sid} appears on row ${seen.rowNumber} with different details. Two people cannot share an SID.`,
        });
      }
      continue;
    }
    seenSids.set(sid, { rowNumber: row.rowNumber, signature });

    const current = existing.get(sid);
    const changes: string[] = [];

    if (current) {
      if (current.firstName !== firstName) changes.push(`first name → ${firstName}`);
      if (current.surname !== surname) changes.push(`surname → ${surname}`);
      if (current.gender !== gender) changes.push(`gender → ${gender}`);
      if (phone && current.phone !== phone) {
        // Never echo the number itself into a preview or audit payload.
        changes.push(current.phone ? "phone updated" : "phone added");
      }
    }

    rows.push({
      rowNumber: row.rowNumber,
      sid,
      firstName,
      surname,
      gender,
      phone,
      action: current ? (changes.length > 0 ? "update" : "unchanged") : "create",
      changes,
      warnings: rowWarnings,
    });
  }

  if (duplicateRowsSkipped > 0) {
    warnings.push(
      `${duplicateRowsSkipped} duplicate row${duplicateRowsSkipped === 1 ? "" : "s"} skipped — the same person listed more than once, with identical details.`,
    );
  }

  return {
    rows,
    errors,
    counts: {
      create: rows.filter((r) => r.action === "create").length,
      update: rows.filter((r) => r.action === "update").length,
      unchanged: rows.filter((r) => r.action === "unchanged").length,
      error: errors.length,
    },
    warnings,
  };
}
