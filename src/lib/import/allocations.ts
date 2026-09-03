import { isBlank, parsePaste, parseQty, type SkippedRow } from "@/lib/paste";

/**
 * Allocating boxes and costumes from a pasted spreadsheet block.
 *
 * These change constantly right up to the event — a group gains four people, a
 * lead drops out, a box is repacked — so the tool has to survive being run
 * twenty times against a sheet that is half-finished. Two rules follow:
 *
 *   A BAD ROW IS SKIPPED AND COUNTED, never fatal. A sheet where forty rows are
 *   ready and a hundred are not is the normal case, not an error, and refusing
 *   the whole paste because row 87 has no SID means nobody can load anything.
 *
 *   THE SAME PLANNER RUNS FOR PREVIEW AND APPLY, so what a reviewer approves is
 *   exactly what gets written. There is no second interpretation of the text.
 *
 * Neither planner touches the database. They turn text into an intention;
 * matching SIDs and item codes to real rows is the service's job, and anything
 * it cannot find comes back from there as a skipped row with a reason.
 *
 * KEYS ARE JOINED WITH A NUL. Event names, box labels and item codes all
 * contain spaces in the real sheets, so a space-joined key cannot be taken
 * apart again — and rows are stored whole rather than reconstructed from a key
 * for the same reason.
 */

const join = (...parts: string[]) => parts.join("\u0000");

export interface BoxAllocationRow {
  /** Event code or name as typed. Resolved by the service. */
  event: string;
  boxLabel: string;
  leadSid: string;
  groupName: string | null;
  code: string;
  qty: number;
}

export interface BoxAllocationPlan {
  rows: BoxAllocationRow[];
  boxes: number;
  totalUnits: number;
  skipped: SkippedRow[];
  warnings: string[];
}

const BOX_HEADERS = ["event", "box", "sid", "group", "code", "qty"];

/**
 * Six columns: Event · Box · Lead SID · Group · Item code · Quantity.
 *
 * One row per item, repeating the box across its contents, because that is the
 * shape a spreadsheet produces. The lead and group come from the FIRST row
 * naming a box, so a half-filled column later in the sheet cannot silently
 * reassign it; a row that disagrees is a warning, not a refusal.
 */
export function planBoxAllocations(input: string): BoxAllocationPlan {
  const rows = parsePaste(input, BOX_HEADERS);
  const skipped: SkippedRow[] = [];
  const warnings: string[] = [];

  /** (event, box) -> the lead and group first claimed for it. */
  const owner = new Map<string, { leadSid: string; groupName: string | null }>();
  /** (event, box, code) -> the row, so a repeated pair replaces rather than doubles. */
  const seen = new Map<string, BoxAllocationRow>();

  for (const row of rows) {
    const [eventRaw, boxRaw, sidRaw, groupRaw, codeRaw, qtyRaw] = row.cells;

    if (isBlank(boxRaw)) {
      skipped.push({ lineNumber: row.lineNumber, reason: "no box number" });
      continue;
    }
    if (isBlank(eventRaw)) {
      skipped.push({ lineNumber: row.lineNumber, reason: `Box ${boxRaw}: no event` });
      continue;
    }
    if (isBlank(sidRaw)) {
      skipped.push({ lineNumber: row.lineNumber, reason: `Box ${boxRaw}: no lead SID` });
      continue;
    }
    if (isBlank(codeRaw)) {
      skipped.push({ lineNumber: row.lineNumber, reason: `Box ${boxRaw}: no item code` });
      continue;
    }
    const qty = parseQty(qtyRaw);
    if (qty === null) {
      skipped.push({
        lineNumber: row.lineNumber,
        reason: `Box ${boxRaw} ${codeRaw}: quantity "${qtyRaw ?? ""}" is not a positive whole number`,
      });
      continue;
    }

    const event = eventRaw!.trim();
    const boxLabel = boxRaw!.trim();
    const leadSid = sidRaw!.trim();
    const groupName = isBlank(groupRaw) ? null : groupRaw!.trim();
    const code = codeRaw!.trim();

    const boxKey = join(event, boxLabel);
    const claimed = owner.get(boxKey);
    if (!claimed) {
      owner.set(boxKey, { leadSid, groupName });
    } else if (claimed.leadSid !== leadSid) {
      warnings.push(
        `Box ${boxLabel} is listed against SID ${claimed.leadSid} and SID ${leadSid} — using ${claimed.leadSid}.`,
      );
    }

    const rowKey = join(event, boxLabel, code);
    if (seen.has(rowKey)) {
      warnings.push(
        `Box ${boxLabel} lists ${code} more than once — using the last quantity (${qty}).`,
      );
    }

    const holder = owner.get(boxKey)!;
    seen.set(rowKey, {
      event,
      boxLabel,
      leadSid: holder.leadSid,
      groupName: holder.groupName,
      code,
      qty,
    });
  }

  const parsed = [...seen.values()].sort(
    (a, b) =>
      a.event.localeCompare(b.event) ||
      a.boxLabel.localeCompare(b.boxLabel, undefined, { numeric: true }) ||
      a.code.localeCompare(b.code),
  );

  return {
    rows: parsed,
    boxes: owner.size,
    totalUnits: parsed.reduce((sum, row) => sum + row.qty, 0),
    skipped,
    warnings,
  };
}

export interface CostumeAllocationRow {
  event: string;
  sid: string;
  code: string;
}

export interface CostumeAllocationPlan {
  rows: CostumeAllocationRow[];
  people: number;
  skipped: SkippedRow[];
  warnings: string[];
}

const COSTUME_HEADERS = ["event", "sid", "code"];

/**
 * Three columns: Event · SID · Costume code.
 *
 * ONE COSTUME PER PERSON PER EVENT. A second row for the same pair replaces the
 * first and says so: the database holds one, and silently keeping whichever
 * happened to be written last is worse than naming the conflict.
 */
export function planCostumeAllocations(input: string): CostumeAllocationPlan {
  const rows = parsePaste(input, COSTUME_HEADERS);
  const skipped: SkippedRow[] = [];
  const warnings: string[] = [];

  /**
   * (event, sid, CODE) -> the row.
   *
   * Keyed on the piece, not the person. It used to be (event, sid): a second
   * line for the same person was treated as a correction to the first, warned
   * about, and thrown away. That read correctly while somebody wore one
   * garment — and would have silently discarded 46 of the 423 Parade Day rows,
   * because 41 of those women wear an OUTFIT: a costume plus its jewellery,
   * sometimes plus a headpiece, each its own catalogue item in its own bag.
   *
   * Keying on the code still collapses an exact duplicate line, so pasting the
   * same sheet twice is a no-op.
   */
  const seen = new Map<string, CostumeAllocationRow>();

  for (const row of rows) {
    const [eventRaw, sidRaw, codeRaw] = row.cells;

    if (isBlank(sidRaw)) {
      skipped.push({ lineNumber: row.lineNumber, reason: "no SID" });
      continue;
    }
    if (isBlank(eventRaw)) {
      skipped.push({ lineNumber: row.lineNumber, reason: `SID ${sidRaw}: no event` });
      continue;
    }
    if (isBlank(codeRaw)) {
      skipped.push({ lineNumber: row.lineNumber, reason: `SID ${sidRaw}: no costume code` });
      continue;
    }

    const event = eventRaw!.trim();
    const sid = sidRaw!.trim();
    const code = codeRaw!.trim();
    seen.set(join(event, sid, code), { event, sid, code });
  }

  const parsed = [...seen.values()].sort(
    (a, b) =>
      a.event.localeCompare(b.event) ||
      a.sid.localeCompare(b.sid) ||
      a.code.localeCompare(b.code),
  );

  return { rows: parsed, people: parsed.length, skipped, warnings };
}
