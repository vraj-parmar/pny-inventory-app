/**
 * What a box actually holds.
 *
 * PURE — no `db` import, so a client component may use this. A service imports
 * Prisma, and a value imported from one drags the whole client into the browser
 * bundle; the build then dies with an opaque chunking error about `node:module`.
 * That has bitten three times, hence this module.
 *
 * THE PACKED COUNT WINS. A box starts as a plan — somebody typed "8 garlands"
 * into a spreadsheet. Packing is the moment a human opens the crate and counts,
 * and from then on the count is the truth: it is what the fetch list asks for,
 * what the person is charged, and what they owe back. The planned number stays
 * on screen beside it as the record of the shortfall.
 *
 * Getting this backwards is the v1 mistake in a new costume: telling somebody
 * they owe two garlands that were never in the box they were handed.
 */

/** One line of a box's contents, as far as the arithmetic here cares. */
export interface BoxLine {
  plannedQty: number;
  packedQty: number | null;
}

/**
 * How many of this item the desk should hand over.
 *
 * Unpacked, that is the plan — packing is not a gate, and a box nobody has got
 * to yet must still be collectable, or a late packing team stalls the desk.
 *
 * Packed, it is the count.
 *
 * NULL FALLS BACK TO THE PLAN, and the distinction matters more than it looks.
 * A count of `0` is somebody saying "I looked, there are none" and removes the
 * line. `null` is "nobody counted this", which is not the same claim and must
 * never remove anything — the failure it prevents is a crate silently vanishing
 * from the desk on the morning a group turns up for it. `markPacked` refuses
 * until every line carries a number, so in the normal flow a packed null cannot
 * arise at all; this is the behaviour for a row that got there some other way,
 * such as a seed or an import, and for those the sheet is the best answer
 * available.
 */
export function issuableQty(line: BoxLine, isPacked: boolean): number {
  if (!isPacked) return line.plannedQty;
  return line.packedQty ?? line.plannedQty;
}

/**
 * Is this line short of its plan, and by how much?
 *
 * Zero unless the box is packed — an uncounted box is not "short", it is
 * unknown, and showing "2 short" against a crate nobody has opened would be an
 * invented fact.
 */
export function shortfall(line: BoxLine, isPacked: boolean): number {
  if (!isPacked) return 0;
  return Math.max(0, line.plannedQty - issuableQty(line, isPacked));
}

/**
 * The lines the desk should actually see.
 *
 * A line counted at zero is not in the box, so it must not reach the fetch list
 * and must not become a `CheckoutLine`. An UNCOUNTED line is not dropped — see
 * `issuableQty`. Filtering here rather than at each call site is what stops one
 * screen offering an item another screen knows is missing.
 */
export function issuableLines<T extends BoxLine>(lines: readonly T[], isPacked: boolean): T[] {
  return lines.filter((line) => issuableQty(line, isPacked) > 0);
}

/** Total units a box will hand over. A packed box counted empty totals zero. */
export function issuableUnits(lines: readonly BoxLine[], isPacked: boolean): number {
  return lines.reduce((sum, line) => sum + issuableQty(line, isPacked), 0);
}

/**
 * Is every line counted?
 *
 * The gate on "Mark packed". A box with no contents can never satisfy it —
 * there is nothing to count, and declaring an empty crate packed would put a
 * box on the desk that hands over nothing.
 */
export function isFullyCounted(lines: readonly BoxLine[]): boolean {
  return lines.length > 0 && lines.every((line) => line.packedQty !== null);
}
