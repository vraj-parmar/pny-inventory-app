import type { Gender } from "@/generated/prisma/client";
import type { ParsedSheet } from "@/lib/import/sheet";
import { cell, hasColumn } from "@/lib/import/sheet";
import type { NormalisedPhone } from "@/lib/phone";
import { normalisePhoneForImport } from "@/lib/phone";

/**
 * Plans a directory import (docs/18-operations-runbook.md, FR-110/FR-112).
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
  phone: NormalisedPhone | null;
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
  phoneE164: string | null;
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
  const seenSids = new Map<string, number>();

  for (const required of ["sid", "firstName", "surname", "gender"] as const) {
    if (!hasColumn(sheet, ...COLUMNS[required])) {
      errors.push({
        rowNumber: 1,
        message: `Missing required column "${COLUMNS[required][0]}". Found: ${sheet.headers.join(", ")}`,
      });
    }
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

    const duplicateOf = seenSids.get(sid);
    if (duplicateOf !== undefined) {
      errors.push({
        rowNumber: row.rowNumber,
        message: `SID ${sid} also appears on row ${duplicateOf}. Each SID must appear once.`,
      });
      continue;
    }
    seenSids.set(sid, row.rowNumber);

    if (firstName === "" && surname === "") {
      errors.push({ rowNumber: row.rowNumber, message: `SID ${sid} has no name` });
      continue;
    }

    const gender = parseGender(genderRaw);
    if (!gender) {
      // Gender is required, not cosmetic: a person without one is invisible to
      // every gender-scoped volunteer (A-01).
      errors.push({
        rowNumber: row.rowNumber,
        message:
          genderRaw === ""
            ? `SID ${sid} has no Gender. It is required — access scoping depends on it.`
            : `SID ${sid} has Gender "${genderRaw}", which is not recognised. Use Gents or Ladies.`,
      });
      continue;
    }

    const rowWarnings: string[] = [];
    let phone: NormalisedPhone | null = null;

    if (phoneRaw !== "") {
      const parsed = normalisePhoneForImport(phoneRaw);
      if (parsed.ok) {
        phone = parsed.phone;
      } else {
        // A bad number never blocks a person: they can still collect, and the
        // desk prompts for a number on first contact.
        rowWarnings.push(
          parsed.missingCountryCode
            ? `Phone "${phoneRaw}" has no country code — add one (e.g. +44, +33, +91, +1). Skipped.`
            : `Phone "${phoneRaw}" could not be read and will be skipped`,
        );
      }
    }

    const current = existing.get(sid);
    const changes: string[] = [];

    if (current) {
      if (current.firstName !== firstName) changes.push(`first name → ${firstName}`);
      if (current.surname !== surname) changes.push(`surname → ${surname}`);
      if (current.gender !== gender) changes.push(`gender → ${gender}`);
      if (phone && current.phoneE164 !== phone.e164) {
        // Never echo the number itself into a preview or audit payload.
        changes.push(current.phoneE164 ? "phone updated" : "phone added");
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
