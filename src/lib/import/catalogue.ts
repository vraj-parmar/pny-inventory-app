import type { ItemType, Location } from "@/generated/prisma/client";
import { formatItemCode, parseItemCode } from "@/lib/item-code";
import type { ImportPlan, RowAction, RowError } from "@/lib/import/directory";
import type { ParsedSheet } from "@/lib/import/sheet";
import { cell, hasColumn } from "@/lib/import/sheet";
import { parseRowLetter } from "@/lib/location";

/**
 * Plans a catalogue import (FR-111/FR-112).
 *
 * Codes in the file are PRESERVED, never renumbered: the owner already knows
 * each item's P-000 / C-000 identity even though nothing is printed yet, and
 * silently reassigning them would break every reference the team holds outside
 * this app. A row with no code gets the next free sequence for its type.
 */

export interface CatalogueRowPlan {
  rowNumber: number;
  code: string;
  type: ItemType;
  seq: number;
  name: string;
  category: string | null;
  description: string | null;
  totalQty: number;
  origin: Location;
  rack: number | null;
  rowLetter: string | null;
  box: number | null;
  action: RowAction;
  changes: string[];
  warnings: string[];
  /** True when we assigned the code rather than reading it from the file. */
  codeAssigned: boolean;
}

export interface ExistingItem {
  id: string;
  code: string;
  type: ItemType;
  seq: number;
  name: string;
  category: string | null;
  totalQty: number;
  origin: Location;
  rack: number | null;
  rowLetter: string | null;
  box: number | null;
  /** On loan plus damaged plus lost — totalQty may never drop below this. */
  committedQty: number;
}

const COLUMNS = {
  code: ["Code", "ItemCode", "Item Code", "ID", "InventoryItemID", "Item ID"],
  type: ["Type", "ItemType", "Kind"],
  name: ["Name", "ItemName", "Item Name", "Description"],
  category: ["Category", "Group"],
  description: ["Notes", "Details", "LongDescription"],
  totalQty: ["TotalQty", "Total Qty", "Quantity", "Qty", "Total"],
  origin: ["Origin", "From", "Source", "Location From"],
  rack: ["Rack", "Aisle"],
  rowLetter: ["Row"],
  box: ["Box", "BoxNo", "Box No."],
};

const TYPE_ALIASES: Record<string, ItemType> = {
  prop: "PROP",
  props: "PROP",
  p: "PROP",
  costume: "COSTUME",
  costumes: "COSTUME",
  c: "COSTUME",
  clothing: "COSTUME",
};

const ORIGIN_ALIASES: Record<string, Location> = {
  india: "INDIA",
  amd: "INDIA",
  india: "INDIA",
  usa: "USA",
  rbv: "USA",
  usa: "USA",
  us: "USA",
  america: "USA",
  london: "LONDON",
  ldn: "LONDON",
  uk: "LONDON",
  paris: "PARIS",
  france: "PARIS",
};

export function parseItemType(input: string): ItemType | null {
  return TYPE_ALIASES[input.trim().toLowerCase().replace(/[^a-z]/g, "")] ?? null;
}

export function parseOrigin(input: string): Location | null {
  return ORIGIN_ALIASES[input.trim().toLowerCase().replace(/[^a-z]/g, "")] ?? null;
}

function parseOptionalInt(input: string): number | null | undefined {
  if (input.trim() === "") return null;
  const parsed = Number.parseInt(input.trim(), 10);
  return Number.isNaN(parsed) ? undefined : parsed;
}

export function planCatalogueImport(
  sheet: ParsedSheet,
  existingByCode: Map<string, ExistingItem>,
  /** Highest sequence currently used per type, for auto-assignment. */
  maxSeqByType: Record<ItemType, number>,
): ImportPlan<CatalogueRowPlan> {
  const rows: CatalogueRowPlan[] = [];
  const errors: RowError[] = [];
  const warnings: string[] = [];
  const seenCodes = new Map<string, number>();
  const nextSeq = { ...maxSeqByType };

  for (const required of ["name", "totalQty"] as const) {
    if (!hasColumn(sheet, ...COLUMNS[required])) {
      errors.push({
        rowNumber: 1,
        message: `Missing required column "${COLUMNS[required][0]}". Found: ${sheet.headers.join(", ")}`,
      });
    }
  }

  const hasCode = hasColumn(sheet, ...COLUMNS.code);
  const hasType = hasColumn(sheet, ...COLUMNS.type);

  if (!hasCode && !hasType) {
    errors.push({
      rowNumber: 1,
      message: 'Needs either a "Code" column (P-001 / C-001) or a "Type" column (Prop / Costume).',
    });
  }

  if (!hasCode) {
    warnings.push(
      "No Code column — codes will be assigned automatically. If your items already have known P-/C- numbers, add a Code column so they are preserved.",
    );
  }

  if (errors.length > 0) {
    return { rows, errors, counts: { create: 0, update: 0, unchanged: 0, error: errors.length }, warnings };
  }

  for (const row of sheet.rows) {
    const rawCode = cell(row, ...COLUMNS.code);
    const rawType = cell(row, ...COLUMNS.type);
    const name = cell(row, ...COLUMNS.name);
    const rawQty = cell(row, ...COLUMNS.totalQty);
    const rawOrigin = cell(row, ...COLUMNS.origin);

    if (name === "") {
      errors.push({ rowNumber: row.rowNumber, message: "Name is blank" });
      continue;
    }

    let type: ItemType | null = null;
    let seq: number | null = null;
    let codeAssigned = false;

    if (rawCode !== "") {
      const parsed = parseItemCode(rawCode);
      if (!parsed) {
        errors.push({
          rowNumber: row.rowNumber,
          message: `Code "${rawCode}" is not a valid item code. Expected P-001 or C-001.`,
        });
        continue;
      }
      type = parsed.type;
      seq = parsed.seq;

      if (rawType !== "") {
        const declared = parseItemType(rawType);
        if (declared && declared !== type) {
          // A mismatch means one of the two is a typo, and guessing which would
          // put the item in the wrong half of the catalogue.
          errors.push({
            rowNumber: row.rowNumber,
            message: `Code "${rawCode}" says ${type} but Type says ${declared}. They must agree.`,
          });
          continue;
        }
      }
    } else {
      type = parseItemType(rawType);
      if (!type) {
        errors.push({
          rowNumber: row.rowNumber,
          message:
            rawType === ""
              ? "No Code and no Type — cannot tell whether this is a prop or a costume."
              : `Type "${rawType}" is not recognised. Use Prop or Costume.`,
        });
        continue;
      }
      seq = (nextSeq[type] ?? 0) + 1;
      nextSeq[type] = seq;
      codeAssigned = true;
    }

    const code = formatItemCode(type, seq);

    const duplicateOf = seenCodes.get(code);
    if (duplicateOf !== undefined) {
      errors.push({
        rowNumber: row.rowNumber,
        message: `${code} also appears on row ${duplicateOf}. Each code must appear once.`,
      });
      continue;
    }
    seenCodes.set(code, row.rowNumber);

    const totalQty = Number.parseInt(rawQty.trim(), 10);
    if (Number.isNaN(totalQty) || totalQty < 0) {
      errors.push({
        rowNumber: row.rowNumber,
        message: `${code} has quantity "${rawQty}", which is not a whole number of 0 or more.`,
      });
      continue;
    }

    const rowWarnings: string[] = [];

    let origin: Location = "LONDON";
    if (rawOrigin !== "") {
      const parsed = parseOrigin(rawOrigin);
      if (parsed) origin = parsed;
      else rowWarnings.push(`Origin "${rawOrigin}" not recognised — defaulting to London`);
    } else {
      rowWarnings.push("No origin given — defaulting to London");
    }

    const rack = parseOptionalInt(cell(row, ...COLUMNS.rack));
    const box = parseOptionalInt(cell(row, ...COLUMNS.box));
    const rowLetterRaw = cell(row, ...COLUMNS.rowLetter);
    const rowLetter = rowLetterRaw === "" ? null : parseRowLetter(rowLetterRaw);

    if (rack === undefined) {
      errors.push({ rowNumber: row.rowNumber, message: `${code} has a non-numeric Rack` });
      continue;
    }
    if (box === undefined) {
      errors.push({ rowNumber: row.rowNumber, message: `${code} has a non-numeric Box` });
      continue;
    }
    if (rowLetter === undefined) {
      errors.push({
        rowNumber: row.rowNumber,
        message: `${code} has Row "${rowLetterRaw}" — it must be a single letter`,
      });
      continue;
    }

    const current = existingByCode.get(code);
    const changes: string[] = [];

    if (current) {
      // Reducing below what is on loan would make availability negative and
      // mean stock exists that the system denies.
      if (totalQty < current.committedQty) {
        errors.push({
          rowNumber: row.rowNumber,
          message: `${code} cannot drop to ${totalQty}: ${current.committedQty} are on loan, damaged or lost.`,
        });
        continue;
      }
      if (current.name !== name) changes.push(`name → ${name}`);
      if (current.totalQty !== totalQty) changes.push(`quantity ${current.totalQty} → ${totalQty}`);
      if (current.origin !== origin) changes.push(`origin → ${origin}`);
      if (current.rack !== rack || current.rowLetter !== rowLetter || current.box !== box) {
        changes.push("location updated");
      }
    }

    rows.push({
      rowNumber: row.rowNumber,
      code,
      type,
      seq,
      name,
      category: cell(row, ...COLUMNS.category) || null,
      description: cell(row, ...COLUMNS.description) || null,
      totalQty,
      origin,
      rack,
      rowLetter,
      box,
      action: current ? (changes.length > 0 ? "update" : "unchanged") : "create",
      changes,
      warnings: rowWarnings,
      codeAssigned,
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
