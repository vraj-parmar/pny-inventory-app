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
}: {
  boxes: readonly string[];
  bags: readonly string[];
  className?: string;
  /** "loud" where finding it IS the instruction — pick-lists, drop-off lists. */
  tone?: "normal" | "loud";
}) {
  if (boxes.length === 0 && bags.length === 0) {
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
