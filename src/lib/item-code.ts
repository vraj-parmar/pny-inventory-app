import type { ItemType } from "@/generated/prisma/client";

/**
 * Item codes: P-000 for props, C-000 for costumes (D11).
 *
 * The human-facing identifier — printed, spoken at the desk, typed into search.
 * It is NOT the primary key: human identifiers get corrected, and with a
 * separate internal id, fixing a mislabelled code is a one-row update rather
 * than a cascade through every loan and shipment that referenced it.
 */

const PREFIX: Record<ItemType, string> = { PROP: "P", COSTUME: "C" };
const TYPE_BY_PREFIX: Record<string, ItemType> = { P: "PROP", C: "COSTUME" };

/** Minimum digits. Sequences beyond 999 simply grow — they are not truncated. */
const PAD = 3;

export function formatItemCode(type: ItemType, seq: number): string {
  if (!Number.isInteger(seq) || seq < 0) {
    throw new Error(`Item sequence must be a non-negative integer, got ${seq}`);
  }
  return `${PREFIX[type]}-${String(seq).padStart(PAD, "0")}`;
}

export interface ParsedItemCode {
  type: ItemType;
  seq: number;
}

/**
 * Parses `P-007` / `c-12` / `P7` into a type and sequence.
 *
 * Lenient about case, separator and padding because this is typed at a desk
 * under time pressure — but strict about the prefix, since a wrong prefix means
 * a genuinely different item.
 */
export function parseItemCode(input: string): ParsedItemCode | null {
  const match = /^\s*([PpCc])\s*-?\s*(\d{1,6})\s*$/.exec(input);
  if (!match) return null;

  const [, prefix, digits] = match;
  if (!prefix || !digits) return null;

  const type = TYPE_BY_PREFIX[prefix.toUpperCase()];
  if (!type) return null;

  return { type, seq: Number.parseInt(digits, 10) };
}

/** Does this look like someone typing a code rather than a name? */
export function looksLikeItemCode(input: string): boolean {
  return parseItemCode(input) !== null;
}
