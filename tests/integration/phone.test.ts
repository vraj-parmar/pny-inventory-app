import { describe, expect, it } from "vitest";

import { whatsappLink, whatsappNumber } from "@/lib/phone";

/**
 * Every case here is a shape that actually occurs in `PersonContact.phone`.
 *
 * The column is stored verbatim by design, and a structural pass over 56,292
 * production rows found: no value beginning `+` at all, 54,622 beginning `0`,
 * UK mobile and landline shapes, French pair-grouped numbers, and a tail of
 * things that are not numbers — email addresses, `n/a`, `#ERROR!`. A link
 * builder that only handles the tidy cases would produce dead WhatsApp links
 * for the rest, which looks like the app failing rather than the data being
 * wrong.
 */

describe("UK numbers, which are almost all of them", () => {
  it("turns a mobile into a country-coded number", () => {
    expect(whatsappNumber("07767 123456")).toBe("447767123456");
    expect(whatsappNumber("07470808088")).toBe("447470808088");
  });

  it("does the same for a landline", () => {
    // WhatsApp will not reach it, which the owner accepted rather than have
    // two different tap targets on a list meant to be worked quickly.
    expect(whatsappNumber("020 8965 2651")).toBe("442089652651");
    expect(whatsappNumber("0117 907 6665")).toBe("441179076665");
  });

  it("copes with the punctuation that is really in there", () => {
    // 103 rows are hyphenated like this. Ten digits, so the result is eleven —
    // a plausible shape, though the value itself is probably foreign or short.
    expect(whatsappNumber("070-990 08 79")).toBe("44709900879");
    expect(whatsappNumber("  07767 123456  ")).toBe("447767123456");
  });
});

describe("numbers that are already international", () => {
  it("keeps the country code it was given", () => {
    expect(whatsappNumber("+33 6 12 34 56 78")).toBe("33612345678");
    expect(whatsappNumber("+91 98250 12345")).toBe("919825012345");
  });
});

describe("French numbers stored without a country code", () => {
  it("is KNOWINGLY wrong, and documented as such", () => {
    /**
     * `06 25 30 51 03` is a French mobile, but nothing in the value says so —
     * it is indistinguishable from a UK number by shape alone, and the data
     * also holds Indian, US and African numbers. The owner chose "assume UK"
     * and copy-and-paste for the rest rather than a guess that fails silently
     * in more directions.
     *
     * This test exists to make that choice visible rather than to bless it: if
     * the rule ever changes, it should change here first.
     */
    expect(whatsappNumber("06 25 30 51 03")).toBe("44625305103");
  });
});

describe("things in the phone column that are not phone numbers", () => {
  it("refuses an email address", () => {
    expect(whatsappNumber("someone@example.com")).toBeNull();
    expect(whatsappNumber("someone@example.org")).toBeNull();
  });

  it("refuses text and spreadsheet errors", () => {
    expect(whatsappNumber("n/a")).toBeNull();
    expect(whatsappNumber("#ERROR!")).toBeNull();
    expect(whatsappNumber("-")).toBeNull();
  });

  it("refuses anything too short to be dialable", () => {
    // 113 rows carry nine digits. A wa.me link built from one opens a chat
    // with nobody.
    expect(whatsappNumber("920 188 982")).toBeNull();
    expect(whatsappNumber("12345")).toBeNull();
  });

  it("refuses anything too long to be a real number", () => {
    expect(whatsappNumber("0123456789012345678")).toBeNull();
  });

  it("refuses nothing at all", () => {
    expect(whatsappNumber(null)).toBeNull();
    expect(whatsappNumber(undefined)).toBeNull();
    expect(whatsappNumber("")).toBeNull();
    expect(whatsappNumber("   ")).toBeNull();
  });
});

describe("the link itself", () => {
  it("is a wa.me url when the number is usable", () => {
    expect(whatsappLink("07767 123456")).toBe("https://wa.me/447767123456");
  });

  it("is null when it is not, so the caller can show plain text", () => {
    expect(whatsappLink("n/a")).toBeNull();
    expect(whatsappLink(null)).toBeNull();
  });
});
