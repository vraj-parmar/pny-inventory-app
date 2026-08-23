/**
 * The ONLY component permitted to say where a physical thing is.
 *
 * It carries rules, not styling. There are no racks, rows or shelf positions
 * any more — a prop is found by its box and a costume by its bag, and those are
 * the two vocabularies the tent actually speaks.
 *
 * Three rules live here so no caller has to remember them:
 *
 *   - Boxes join with "·" and bags with "or". Two boxes means open both; two
 *     bags means either will do. Joining them alike costs somebody a walk.
 *   - Nothing found is stated, never left blank. An item nobody can place is a
 *     real problem, and empty space reads as "no problem" while sending a
 *     volunteer wandering.
 *   - Boxes lead. A prop in a box is in exactly one place that matters; a bag
 *     is storage and the fallback.
 */
export function PlaceLabel({
  boxes,
  bags,
  className = "",
  tone = "normal",
  warnWhenNowhere = true,
}: {
  boxes: readonly string[];
  bags: readonly string[];
  className?: string;
  /** "loud" where finding it IS the instruction — fetch lists, shelving lists. */
  tone?: "normal" | "loud";
  /**
   * Off where being in no container is unremarkable.
   *
   * On a fetch list an unplaceable item is a real problem and must shout. In a
   * catalogue search it is just a fact about most props — shouting it on every
   * row turns the whole list orange and teaches people to ignore the colour
   * that is supposed to mean "you cannot find this".
   */
  warnWhenNowhere?: boolean;
}) {
  if (boxes.length === 0 && bags.length === 0) {
    if (!warnWhenNowhere) return null;
    return (
      <span className={`text-sm font-medium text-warn ${className}`}>Not in a box or bag</span>
    );
  }

  const parts = [
    boxes.length > 0 ? boxes.map((label) => `Box ${label}`).join(" · ") : null,
    bags.length > 0 ? bags.map((label) => `Bag ${label}`).join(" or ") : null,
  ].filter(Boolean);

  return (
    <span
      className={`${tone === "loud" ? "text-base font-semibold text-ink" : "text-sm text-ink-soft"} ${className}`}
    >
      {parts.join(" · ")}
    </span>
  );
}
