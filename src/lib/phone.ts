/**
 * Turning a stored contact number into a WhatsApp link.
 *
 * Volunteers chase people on UK SIMs, so a normal dial to a French number is
 * charged at international rates. `wa.me` costs nothing — but it takes digits
 * only, no `+`, no spaces, and a full country code, none of which this column
 * is guaranteed to hold.
 *
 * WHAT IS ACTUALLY STORED. `PersonContact.phone` is deliberately verbatim —
 * "no parsing, validation or normalisation", per the schema — and 56,292 real
 * rows bear that out:
 *
 *   - NOT ONE begins with `+`. There is no E.164 anywhere in the data
 *   - 54,622 begin with `0`; ~46,000 are UK mobile shaped, ~4,600 UK landline
 *   - ~1,970 are French, written in pairs: `06 25 30 51 03`
 *   - and the column contains things that are not numbers at all — email
 *     addresses, the literal `n/a`, `#ERROR!`, values starting `(` or `-`
 *
 * SO THE RULE IS "ASSUME UK", by the owner's decision. Numbers exist for
 * France, other EU countries, India, the US and Africa, and guessing between
 * them is not worth the failure modes; the number stays visible on screen so a
 * volunteer can copy the rare foreign one. In practice, with no `+` anywhere,
 * "assume UK" reduces to "a leading 0 becomes 44".
 *
 * This knowingly mis-codes the French numbers. That is the accepted trade, and
 * it is why the displayed text is never rewritten — only the link is.
 *
 * JUNK MUST NOT BECOME A LINK. A `wa.me` href built from `n/a` opens WhatsApp
 * to nobody, which reads as the app being broken rather than the data being
 * wrong. Anything that cannot produce a plausible international number returns
 * null, and the caller shows the raw text instead.
 */

/** E.164: a country code plus a national number, 10–15 digits in practice. */
const MIN_DIGITS = 10;
const MAX_DIGITS = 15;

/**
 * The digits to put after `wa.me/`, or null when the stored value cannot make
 * a plausible number.
 */
export function whatsappNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;

  const value = raw.trim();
  // An email address in the phone column is not a typo to work around.
  if (value.includes("@")) return null;

  const international = value.startsWith("+");
  const digits = value.replace(/\D/g, "");
  if (digits === "") return null;

  const normalised = international
    ? digits
    : digits.startsWith("0")
      ? // "Assume UK": drop the trunk 0, add the country code.
        `44${digits.slice(1)}`
      : digits;

  if (normalised.length < MIN_DIGITS || normalised.length > MAX_DIGITS) return null;
  return normalised;
}

/** The full link, or null when there is nothing dialable. */
export function whatsappLink(raw: string | null | undefined): string | null {
  const number = whatsappNumber(raw);
  return number ? `https://wa.me/${number}` : null;
}
