import type { CountryCode } from "libphonenumber-js";
import { parsePhoneNumberFromString } from "libphonenumber-js";

/**
 * Phone numbers, stored E.164 (FR-13).
 *
 * International numbers are the NORM here, not an edge case — people arrive
 * from France, the UK, India and the USA. Real parsing rather than a regex,
 * because a French mobile written `06 12 34 56 78` and `+33 6 12 34 56 78` are
 * the same number and must not become two records.
 */

export interface Country {
  code: CountryCode;
  label: string;
  dial: string;
}

/** Pinned to the top of the selector — where this event's people travel from. */
export const PRIMARY_COUNTRIES: Country[] = [
  { code: "FR", label: "France", dial: "+33" },
  { code: "GB", label: "United Kingdom", dial: "+44" },
  { code: "IN", label: "India", dial: "+91" },
  { code: "US", label: "United States", dial: "+1" },
];

/** Europe, plus the rest of the common ones. Listed after the primaries. */
export const SECONDARY_COUNTRIES: Country[] = [
  { code: "BE", label: "Belgium", dial: "+32" },
  { code: "CA", label: "Canada", dial: "+1" },
  { code: "CH", label: "Switzerland", dial: "+41" },
  { code: "DE", label: "Germany", dial: "+49" },
  { code: "ES", label: "Spain", dial: "+34" },
  { code: "IE", label: "Ireland", dial: "+353" },
  { code: "IT", label: "Italy", dial: "+39" },
  { code: "NL", label: "Netherlands", dial: "+31" },
  { code: "PT", label: "Portugal", dial: "+351" },
  { code: "AT", label: "Austria", dial: "+43" },
  { code: "SE", label: "Sweden", dial: "+46" },
  { code: "NO", label: "Norway", dial: "+47" },
  { code: "DK", label: "Denmark", dial: "+45" },
  { code: "PL", label: "Poland", dial: "+48" },
  { code: "AU", label: "Australia", dial: "+61" },
  { code: "NZ", label: "New Zealand", dial: "+64" },
  { code: "ZA", label: "South Africa", dial: "+27" },
  { code: "AE", label: "United Arab Emirates", dial: "+971" },
  { code: "KE", label: "Kenya", dial: "+254" },
  { code: "SG", label: "Singapore", dial: "+65" },
];

export const ALL_COUNTRIES: Country[] = [...PRIMARY_COUNTRIES, ...SECONDARY_COUNTRIES];

/** The event is in Paris, so a bare national number is most likely French. */
export const DEFAULT_COUNTRY: CountryCode = "FR";

export interface NormalisedPhone {
  /** The source of truth. E.164 is what gets stored and dialled. */
  e164: string;
  /**
   * Best-effort ISO country, for display only — NEVER treat it as identity.
   *
   * Several countries share a dialling code: +44 covers the UK, Guernsey,
   * Jersey and the Isle of Man, and +1 covers the USA, Canada and much of the
   * Caribbean. A perfectly valid UK mobile can therefore come back as `GG`.
   * That is not a bug and must not be "corrected" — the E.164 number is
   * identical either way and dials the same.
   */
  country: string | null;
  /**
   * True when the number carried no country code and the default was applied.
   * Import surfaces these for review: guessing wrong is silent until someone
   * cannot be reached.
   */
  countryAssumed: boolean;
}

export type PhoneResult =
  | { ok: true; phone: NormalisedPhone }
  | { ok: false; reason: string };

export function normalisePhone(
  input: string,
  defaultCountry: CountryCode = DEFAULT_COUNTRY,
): PhoneResult {
  const trimmed = input.trim();
  if (trimmed === "") return { ok: false, reason: "empty" };

  const hasCountryCode = trimmed.startsWith("+") || trimmed.startsWith("00");

  // "0033 6..." is how some exports write an international number.
  const candidate = trimmed.startsWith("00") ? `+${trimmed.slice(2)}` : trimmed;

  const parsed = parsePhoneNumberFromString(
    candidate,
    hasCountryCode ? undefined : defaultCountry,
  );

  if (!parsed) {
    return { ok: false, reason: "Could not be read as a phone number" };
  }
  if (!parsed.isValid()) {
    return { ok: false, reason: "Not a valid number for that country" };
  }

  return {
    ok: true,
    phone: {
      e164: parsed.number,
      country: parsed.country ?? null,
      countryAssumed: !hasCountryCode,
    },
  };
}

export type ImportPhoneResult =
  | { ok: true; phone: NormalisedPhone }
  | { ok: false; reason: string; missingCountryCode: boolean };

/**
 * Normalises a number for IMPORT. A country code is compulsory.
 *
 * The directory spans four countries, so a bare national number is genuinely
 * ambiguous and there is no safe way to resolve it:
 *
 *   - Assuming one country silently drops every number from the other three.
 *   - Trying each country in turn produces confidently WRONG numbers. Measured:
 *     a German `0151 23456789` parses as an Indian number, because India's
 *     numbering plan matches almost any ten-digit string.
 *
 * A missing number is recoverable — the desk prompts for one on first
 * collection. A plausible-looking wrong number is not, because nobody knows to
 * check it until they cannot reach someone about an overdue costume.
 *
 * So the file must say. `+33 6 12 34 56 78` and `0033 6 12 34 56 78` are both
 * accepted; `06 12 34 56 78` is not.
 *
 * Note this applies to IMPORT only. At the desk a volunteer picks the country
 * from a selector, so national format is fine there — the country is stated
 * either way.
 */
export function normalisePhoneForImport(input: string): ImportPhoneResult {
  const trimmed = input.trim();
  if (trimmed === "") {
    return { ok: false, reason: "empty", missingCountryCode: false };
  }

  if (!trimmed.startsWith("+") && !trimmed.startsWith("00")) {
    return {
      ok: false,
      reason: "No country code",
      missingCountryCode: true,
    };
  }

  const result = normalisePhone(trimmed);
  return result.ok
    ? { ok: true, phone: result.phone }
    : { ok: false, reason: result.reason, missingCountryCode: false };
}

/** Readable form for display after an audited reveal. Never used for storage. */
export function formatPhoneForDisplay(e164: string): string {
  const parsed = parsePhoneNumberFromString(e164);
  return parsed?.formatInternational() ?? e164;
}
