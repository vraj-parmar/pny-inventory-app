import type { CountryCode } from "libphonenumber-js";
import { describe, expect, it } from "vitest";

import {
  ALL_COUNTRIES,
  PRIMARY_COUNTRIES,
  formatPhoneForDisplay,
  normalisePhone,
} from "@/lib/phone";

/**
 * Coverage is driven by where this event's people actually travel from:
 * France, the UK, India and the USA first, then the European countries
 * volunteers are most likely to arrive from.
 */

interface Case {
  country: string;
  input: string;
  /** Set when the input is a bare national number needing a default country. */
  defaultCountry?: CountryCode;
  e164: string;
}

const CASES: Case[] = [
  // France — the event's home country and the default for bare numbers.
  { country: "France", input: "+33 6 12 34 56 78", e164: "+33612345678" },
  { country: "France", input: "06 12 34 56 78", defaultCountry: "FR", e164: "+33612345678" },
  { country: "France (landline)", input: "+33 1 42 68 53 00", e164: "+33142685300" },

  // UK
  { country: "UK", input: "+44 7400 123456", e164: "+447400123456" },
  { country: "UK", input: "07400 123456", defaultCountry: "GB", e164: "+447400123456" },
  { country: "UK (landline)", input: "+44 20 7946 0958", e164: "+442079460958" },

  // India
  { country: "India", input: "+91 98250 12345", e164: "+919825012345" },
  { country: "India", input: "9825012345", defaultCountry: "IN", e164: "+919825012345" },
  { country: "India (landline)", input: "+91 22 2820 1234", e164: "+912228201234" },

  // USA
  { country: "USA", input: "+1 202 555 0143", e164: "+12025550143" },
  { country: "USA", input: "(202) 555-0143", defaultCountry: "US", e164: "+12025550143" },
  { country: "USA", input: "+1 415 555 2671", e164: "+14155552671" },

  // Other European countries volunteers arrive from.
  { country: "Germany", input: "+49 151 23456789", e164: "+4915123456789" },
  { country: "Germany", input: "0151 23456789", defaultCountry: "DE", e164: "+4915123456789" },
  { country: "Italy", input: "+39 320 123 4567", e164: "+393201234567" },
  { country: "Spain", input: "+34 612 345 678", e164: "+34612345678" },
  { country: "Belgium", input: "+32 470 12 34 56", e164: "+32470123456" },
  { country: "Netherlands", input: "+31 6 12345678", e164: "+31612345678" },
  { country: "Portugal", input: "+351 912 345 678", e164: "+351912345678" },
  { country: "Switzerland", input: "+41 78 123 45 67", e164: "+41781234567" },
  { country: "Ireland", input: "+353 85 123 4567", e164: "+353851234567" },
];

describe("normalisePhone — country coverage", () => {
  for (const testCase of CASES) {
    it(`${testCase.country}: ${testCase.input}`, () => {
      const result = normalisePhone(
        testCase.input,
        testCase.defaultCountry ?? "FR",
      );
      expect(result.ok).toBe(true);
      expect(result.ok && result.phone.e164).toBe(testCase.e164);
    });
  }
});

describe("normalisePhone — formatting tolerance", () => {
  it("collapses the many ways one number gets written into a single form", () => {
    // The same number written five ways must not become five records.
    const forms = [
      "+33612345678",
      "+33 6 12 34 56 78",
      "+33-6-12-34-56-78",
      "+33.612.345.678",
      "0033612345678",
    ];
    for (const form of forms) {
      expect(normalisePhone(form).ok && normalisePhone(form), form).toMatchObject({
        phone: { e164: "+33612345678" },
      });
    }
  });

  it("flags when the country code was assumed rather than given", () => {
    // Guessing wrong is silent until someone cannot be reached, so import
    // surfaces these for review.
    const assumed = normalisePhone("06 12 34 56 78", "FR");
    expect(assumed.ok && assumed.phone.countryAssumed).toBe(true);

    const explicit = normalisePhone("+33 6 12 34 56 78");
    expect(explicit.ok && explicit.phone.countryAssumed).toBe(false);
  });
});

describe("normalisePhone — shared dialling codes", () => {
  it("does not treat `country` as identity for +44", () => {
    // +44 covers the UK, Guernsey, Jersey and the Isle of Man. A valid UK
    // mobile can come back as GG. The E.164 number is identical and dials the
    // same, so the number is the source of truth and country is display only.
    const result = normalisePhone("+44 7911 123456");
    expect(result.ok).toBe(true);
    expect(result.ok && result.phone.e164).toBe("+447911123456");
    expect(result.ok && ["GB", "GG", "JE", "IM"]).toContain(
      result.ok ? result.phone.country : null,
    );
  });

  it("parses +1 numbers regardless of US/Canada attribution", () => {
    const result = normalisePhone("+1 604 555 0199");
    expect(result.ok && result.phone.e164).toBe("+16045550199");
  });
});

describe("normalisePhone — rejection", () => {
  it("rejects blanks and nonsense rather than storing them", () => {
    for (const input of ["", "   ", "not a number", "123", "abcdefghij"]) {
      expect(normalisePhone(input).ok, input).toBe(false);
    }
  });

  it("rejects a number of the wrong length for its country", () => {
    expect(normalisePhone("+33 6 12").ok).toBe(false);
    expect(normalisePhone("+44 7400 12").ok).toBe(false);
  });

  it("rejects Ofcom's reserved drama range", () => {
    // 07700 900xxx is reserved for film and TV and is not dialable. Worth
    // rejecting: it is exactly the number someone invents when testing.
    expect(normalisePhone("+44 7700 900123").ok).toBe(false);
  });
});

describe("country list", () => {
  it("pins the four countries this event draws from", () => {
    expect(PRIMARY_COUNTRIES.map((c) => c.code)).toEqual(["FR", "GB", "IN", "US"]);
  });

  it("has no duplicate country codes", () => {
    const codes = ALL_COUNTRIES.map((c) => c.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("can parse a national number for every country offered", () => {
    // If a country is in the selector, choosing it must actually work.
    for (const country of ALL_COUNTRIES) {
      const result = normalisePhone(`${country.dial} 000`, country.code);
      // Either invalid (too short) or parsed — never a thrown error.
      expect(typeof result.ok).toBe("boolean");
    }
  });
});

describe("formatPhoneForDisplay", () => {
  it("renders stored E.164 readably per country", () => {
    expect(formatPhoneForDisplay("+33612345678")).toBe("+33 6 12 34 56 78");
    expect(formatPhoneForDisplay("+447400123456")).toBe("+44 7400 123456");
    expect(formatPhoneForDisplay("+919825012345")).toBe("+91 98250 12345");
    expect(formatPhoneForDisplay("+12025550143")).toBe("+1 202 555 0143");
  });

  it("passes through anything unparseable rather than throwing", () => {
    expect(formatPhoneForDisplay("nonsense")).toBe("nonsense");
  });
});
