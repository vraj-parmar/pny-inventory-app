/**
 * A contact number, shown.
 *
 * This replaced a reveal button that hid the number until tapped and wrote an
 * audit row each time. Two reasons it went:
 *
 *   ACCESS IS THE CONTROL NOW. Reaching any screen that renders this already
 *   means desk access, so a tap added a step without adding a gate — and the
 *   desk has to CHECK the number on every collection, which it cannot do
 *   against something it is not allowed to see.
 *
 *   THE AUDIT ROW SAID NOTHING NEW. A collection already records who served
 *   whom; a "viewed" row beside it adds no fact and buries the entries that
 *   matter. Changing a number is still audited, because that changes the
 *   database.
 *
 * Rendered as a tel: link — on a phone, chasing somebody should be one tap, and
 * that is the entire purpose of the overdue list.
 */
export function PhoneNumber({
  phone,
  className = "",
}: {
  phone: string | null;
  className?: string;
}) {
  if (!phone) {
    return (
      <span className={`text-sm font-medium text-warn ${className}`}>
        No number on record — nothing they take can be chased
      </span>
    );
  }

  return (
    <a
      href={`tel:${phone.replace(/\s+/g, "")}`}
      className={`tabular inline-flex min-h-11 items-center font-mono text-base font-medium text-brand underline-offset-2 hover:underline ${className}`}
    >
      {phone}
    </a>
  );
}
