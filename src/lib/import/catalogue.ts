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
  /** Transport route as written, e.g. "AMD - LDN". Blank when not shipping. */
  route: string;
  /** Departure date for the leg that ends in Paris, `YYYY-MM-DD`. */
  departureDate: string;
  /** Expected arrival in Paris, `YYYY-MM-DD`. */
  arrivalDate: string;
  /** Whether this item has already left on its container. */
  dispatched: boolean;
  /** Whether it has already reached Paris. */
  arrivedParis: boolean;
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
  rack: ["Rack", "Rack No.", "RackNo", "Aisle"],
  rowLetter: ["Row"],
  box: ["Box", "BoxNo", "Box No."],
  photoUrl: ["PhotoUrl", "Photo", "Picture", "Image"],
  route: ["Transport Route", "Route"],
  departureDate: [
    "Expected date of departure from London",
    "Expected Departure",
    "Departure Date",
  ],
  arrivalDate: ["expected date of arrival in paris", "Expected Arrival", "Arrival Date"],
  dispatched: ["Dispatched from London", "Dispatched"],
  arrivedParis: ["Arrived in paris", "Arrived"],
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

      const declaredRaw = rawType || cell(row, ...COLUMNS.category);
      if (declaredRaw !== "") {
        const declared = parseItemType(declaredRaw);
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
      // Some exports put "Prop"/"Costume" in a column called Category rather
      // than Type. Fall back to it before giving up.
      type = parseItemType(rawType) || parseItemType(cell(row, ...COLUMNS.category));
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

    /**
     * Origin, preferring an explicit column but falling back to the transport
     * route's prefix — "AMD - LDN" and "RBV - LDN" both say where the goods
     * started, which is exactly what Item.origin records.
     */
    const rawRoute = cell(row, ...COLUMNS.route);
    let origin: Location = "LONDON";
    if (rawOrigin !== "") {
      const parsed = parseOrigin(rawOrigin);
      if (parsed) origin = parsed;
      else rowWarnings.push(`Origin "${rawOrigin}" not recognised — defaulting to London`);
    } else if (rawRoute !== "" && !/^none/i.test(rawRoute)) {
      const parsed = parseOrigin(rawRoute.split(/[-–—]/)[0] ?? "");
      if (parsed) origin = parsed;
      else rowWarnings.push(`Route "${rawRoute}" gave no origin — defaulting to London`);
    } else {
      rowWarnings.push("No origin or route given — defaulting to London");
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
      // If Category just repeats the type ("Prop"/"Costume") it carries no
      // information — storing it would give every item the same useless label.
      category: (() => {
        const raw = cell(row, ...COLUMNS.category);
        return raw === "" || parseItemType(raw) !== null ? null : raw;
      })(),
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
      route: rawRoute,
      departureDate: cell(row, ...COLUMNS.departureDate),
      arrivalDate: cell(row, ...COLUMNS.arrivalDate),
      dispatched: /^(true|yes|y|1)$/i.test(cell(row, ...COLUMNS.dispatched)),
      arrivedParis: /^(true|yes|y|1)$/i.test(cell(row, ...COLUMNS.arrivedParis)),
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

// ---------------------------------------------------------------------------
// Containers
// ---------------------------------------------------------------------------

/**
 * A "container" in the team's language is every item sharing a transport route
 * AND a departure date — they travel together, so they are tracked together.
 * That is exactly a Shipment, so no schema change was needed.
 *
 * The departure-date column means "departs for Paris" whatever the origin: the
 * team keeps one date column rather than one per leg, and treats USA stock as
 * simply arriving via London. So EVERY container ends in Paris, and the route
 * only says where the goods started.
 */
export interface DerivedShipment {
  key: string;
  reference: string;
  route: string;
  leg: "LONDON_TO_PARIS" | "ARRIVE_PARIS";
  origin: Location;
  departureDate: string;
  arrivalDate: string;
  itemCodes: string[];
  units: number;
  allDispatched: boolean;
  allArrived: boolean;
}

/** "AMD - LDN 2" is the same container as "AMD - LDN" — confirmed a typo. */
function normaliseRoute(route: string): string {
  return route.trim().replace(/\s+\d+$/, "");
}

export function deriveShipments(
  rows: CatalogueRowPlan[],
  quantities: Map<string, number>,
): DerivedShipment[] {
  const groups = new Map<string, DerivedShipment>();

  for (const row of rows) {
    const route = normaliseRoute(row.route);
    // No route, or "None - need to source": not travelling yet.
    if (route === "" || /^none/i.test(route)) continue;

    const key = `${route}|${row.departureDate}`;
    const endsInLondon = /ldn|london/i.test(route.split(/[-–—]/).slice(1).join("-"));

    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        reference: `${route} · departs ${row.departureDate || "date TBC"}`,
        route,
        // Staged in London means the tracked leg is London → Paris. Direct
        // means it simply arrives in Paris.
        leg: endsInLondon ? "LONDON_TO_PARIS" : "ARRIVE_PARIS",
        origin: endsInLondon ? "LONDON" : row.origin,
        departureDate: row.departureDate,
        arrivalDate: row.arrivalDate,
        itemCodes: [],
        units: 0,
        allDispatched: true,
        allArrived: true,
      };
      groups.set(key, group);
    }

    group.itemCodes.push(row.code);
    group.units += quantities.get(row.code) ?? row.totalQty;
    if (!row.dispatched) group.allDispatched = false;
    if (!row.arrivedParis) group.allArrived = false;
    if (!group.arrivalDate && row.arrivalDate) group.arrivalDate = row.arrivalDate;
  }

  return [...groups.values()].sort((a, b) => a.reference.localeCompare(b.reference));
}
