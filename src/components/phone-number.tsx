import { whatsappLink } from "@/lib/phone";

/**
 * A contact number, shown, and openable in WhatsApp.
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
 * WHATSAPP, NOT `tel:`. The people doing the chasing are on UK SIMs and a
 * proportion of the numbers are French, so a normal dial bills them at
 * international rates for every follow-up. `wa.me` costs nothing.
 *
 * THE TEXT IS NEVER REWRITTEN. Only the link is normalised. The desk reads this
 * number back to the person out loud, and a volunteer needs to be able to copy
 * it verbatim for the numbers "assume UK" gets wrong — so what is on screen
 * stays exactly what is stored.
 *
 * NOT EVERY VALUE IS A NUMBER. The column holds email addresses, `n/a` and
 * `#ERROR!` among the real ones. Those render as plain text: a link built from
 * `n/a` opens WhatsApp to nobody, which reads as the app being broken rather
 * than the data being wrong.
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

  const link = whatsappLink(phone);

  if (!link) {
    return (
      <span className={`tabular inline-flex min-h-11 items-center font-mono text-base text-warn ${className}`}>
        {phone} — not a usable number
      </span>
    );
  }

  return (
    <a
      href={link}
      target="_blank"
      rel="noopener noreferrer"
      className={`tabular inline-flex min-h-11 items-center font-mono text-base font-medium text-brand underline-offset-2 hover:underline ${className}`}
    >
      {phone}
    </a>
  );
}
