import { describe, expect, it } from "vitest";

import { parseCsv } from "@/lib/import/csv";
import type { ExistingPerson } from "@/lib/import/directory";
import { parseGender, planDirectoryImport } from "@/lib/import/directory";
import type { ParsedSheet } from "@/lib/import/sheet";
import { normaliseHeader } from "@/lib/import/sheet";

/** Builds a ParsedSheet from CSV text, mirroring what parseUpload produces. */
function sheet(csv: string): ParsedSheet {
  const matrix = parseCsv(csv);
  const headers = (matrix[0] ?? []).map((h) => h.trim());
  const keys = headers.map(normaliseHeader);
  return {
    headers,
    rows: matrix.slice(1).map((raw, index) => ({
      rowNumber: index + 2,
      cells: Object.fromEntries(keys.map((k, i) => [k, (raw[i] ?? "").trim()])),
    })),
  };
}

const existing = (people: Partial<ExistingPerson>[]): Map<string, ExistingPerson> =>
  new Map(
    people.map((p) => [
      p.sid!,
      {
        id: p.id ?? `id-${p.sid}`,
        sid: p.sid!,
        firstName: p.firstName ?? "First",
        surname: p.surname ?? "Last",
        gender: p.gender ?? "GENTS",
        phone: p.phone ?? null,
      },
    ]),
  );

const HEADER = "SID,FirstName,Surname,Gender,Phone";

describe("parseGender", () => {
  it("accepts the wordings people actually type", () => {
    for (const input of ["Gents", "gents", "MALE", "M", "men"]) {
      expect(parseGender(input), input).toBe("GENTS");
    }
    for (const input of ["Ladies", "ladies", "FEMALE", "F", "women"]) {
      expect(parseGender(input), input).toBe("LADIES");
    }
  });

  it("rejects anything ambiguous rather than guessing", () => {
    for (const input of ["", "other", "x", "unknown"]) {
      expect(parseGender(input), input).toBeNull();
    }
  });
});

describe("planDirectoryImport", () => {
  it("plans creates for people not already present", () => {
    const plan = planDirectoryImport(
      sheet(`${HEADER}\n1001,Nikhil,Patel,Gents,+33612345678`),
      new Map(),
    );
    expect(plan.counts).toMatchObject({ create: 1, update: 0, unchanged: 0, error: 0 });
    expect(plan.rows[0]).toMatchObject({ sid: "1001", gender: "GENTS", action: "create" });
    expect(plan.rows[0]?.phone).toBe("+33612345678");
  });

  it("is idempotent — re-importing identical data changes nothing", () => {
    // FR-112. This is the property that makes it safe to re-run an updated file.
    const csv = `${HEADER}\n1001,Nikhil,Patel,Gents,+33612345678`;
    const plan = planDirectoryImport(
      sheet(csv),
      existing([
        { sid: "1001", firstName: "Nikhil", surname: "Patel", gender: "GENTS", phone: "+33612345678" },
      ]),
    );
    expect(plan.counts).toMatchObject({ create: 0, update: 0, unchanged: 1, error: 0 });
  });

  it("detects genuine changes and names them", () => {
    const plan = planDirectoryImport(
      sheet(`${HEADER}\n1001,Nikhilkumar,Patel,Gents,`),
      existing([{ sid: "1001", firstName: "Nikhil", surname: "Patel", gender: "GENTS" }]),
    );
    expect(plan.counts.update).toBe(1);
    expect(plan.rows[0]?.changes).toContain("first name → Nikhilkumar");
  });

  it("never puts a phone number in the change description", () => {
    // Previews are shown on screen and summarised into the audit log.
    const plan = planDirectoryImport(
      sheet(`${HEADER}\n1001,Nikhil,Patel,Gents,+33698765432`),
      existing([{ sid: "1001", firstName: "Nikhil", surname: "Patel", phone: "+33612345678" }]),
    );
    expect(plan.rows[0]?.changes).toContain("phone updated");
    expect(JSON.stringify(plan.rows[0]?.changes)).not.toContain("698765432");
  });

  it("rejects a row with no gender — it is required, not cosmetic", () => {
    // A-01: a person with no gender is invisible to every scoped volunteer.
    const plan = planDirectoryImport(sheet(`${HEADER}\n1001,Nikhil,Patel,,`), new Map());
    expect(plan.counts.error).toBe(1);
    expect(plan.errors[0]?.message).toMatch(/Gender/);
    expect(plan.rows).toHaveLength(0);
  });

  it("rejects an unrecognised gender rather than guessing", () => {
    const plan = planDirectoryImport(sheet(`${HEADER}\n1001,Nikhil,Patel,Other,`), new Map());
    expect(plan.errors[0]?.message).toMatch(/not recognised/);
  });

  it("reports the Excel row number so an error is actionable", () => {
    const plan = planDirectoryImport(
      sheet(`${HEADER}\n1001,A,B,Gents,\n1002,C,D,,`),
      new Map(),
    );
    // Row 3 in Excel: header is row 1, first record row 2.
    expect(plan.errors[0]?.rowNumber).toBe(3);
  });

  it("rejects a duplicate SID whose details CONFLICT", () => {
    // Two different people wearing one SID is unresolvable downstream.
    const plan = planDirectoryImport(
      sheet(`${HEADER}\n1001,A,B,Gents,\n1001,C,D,Ladies,`),
      new Map(),
    );
    expect(plan.counts.error).toBe(1);
    expect(plan.errors[0]?.message).toMatch(/different details/);
  });

  it("SKIPS a duplicate SID whose details are identical", () => {
    // Real exports repeat people: the supplied directory listed 74 SIDs two or
    // three times, every one an exact repeat. Failing the whole import over
    // that would be useless pedantry.
    const plan = planDirectoryImport(
      sheet(`${HEADER}\n1001,A,B,Gents,\n1001,A,B,Gents,\n1002,C,D,Ladies,`),
      new Map(),
    );
    expect(plan.counts).toMatchObject({ create: 2, error: 0 });
    expect(plan.warnings.some((w) => /duplicate row/.test(w))).toBe(true);
  });

  it("fails fast when a required column is missing", () => {
    const plan = planDirectoryImport(sheet("SID,FirstName\n1001,Nikhil"), new Map());
    expect(plan.errors[0]?.message).toMatch(/Missing required column "Surname"/);
    expect(plan.rows).toHaveLength(0);
  });

  it("accepts alternative column names", () => {
    // The v1 export used SId / ContactTel; a new export might use Last Name.
    const plan = planDirectoryImport(
      sheet("SId,First Name,Last Name,Sex,ContactTel\n1001,Nikhil,Patel,M,+33612345678"),
      new Map(),
    );
    expect(plan.counts.create).toBe(1);
    expect(plan.rows[0]?.phone).toBe("+33612345678");
  });

  it("ignores column order and extra columns", () => {
    const plan = planDirectoryImport(
      sheet("Notes,Gender,Surname,SID,FirstName\nignore me,Ladies,Trivedi,2001,Priya"),
      new Map(),
    );
    expect(plan.rows[0]).toMatchObject({ sid: "2001", surname: "Trivedi", gender: "LADIES" });
  });

  it("stores the phone exactly as supplied, without validating it", () => {
    // Numbers are assumed correct at source. The app does no parsing,
    // normalisation or validation — deliberately, so a formatting quirk can
    // never drop a contact detail or block an import.
    const plan = planDirectoryImport(
      sheet(
        [
          HEADER,
          "1001,A,B,Gents,+44 7400 123456",
          "1002,C,D,Ladies,07400 123456",
          "1003,E,F,Gents,06 12 34 56 78",
          "1004,G,H,Ladies,ask reception",
        ].join("\n"),
      ),
      new Map(),
    );
    expect(plan.counts).toMatchObject({ create: 4, error: 0 });
    expect(plan.rows.map((r) => r.phone)).toEqual([
      "+44 7400 123456",
      "07400 123456",
      "06 12 34 56 78",
      "ask reception",
    ]);
    expect(plan.rows.every((r) => r.warnings.length === 0)).toBe(true);
  });

  it("treats a blank phone as absent", () => {
    const plan = planDirectoryImport(
      sheet(`${HEADER}\n1001,A,B,Gents,`),
      new Map(),
    );
    expect(plan.rows[0]?.phone).toBeNull();
  });

  it("warns when the file has no Phone column at all", () => {
    const plan = planDirectoryImport(
      sheet("SID,FirstName,Surname,Gender\n1001,Nikhil,Patel,Gents"),
      new Map(),
    );
    expect(plan.counts.create).toBe(1);
    expect(plan.warnings[0]).toMatch(/No Phone column/);
  });

  it("does not remove people who are absent from a later file", () => {
    // Non-destructive: someone missing from an updated export may still have
    // items out. Removal is a deliberate deactivation, never an import effect.
    const plan = planDirectoryImport(
      sheet(`${HEADER}\n1001,Nikhil,Patel,Gents,`),
      existing([{ sid: "1001" }, { sid: "9999" }]),
    );
    expect(plan.rows.map((r) => r.sid)).toEqual(["1001"]);
    expect(plan.counts).toMatchObject({ create: 0, error: 0 });
  });

  it("preserves a leading zero in an SID", () => {
    const plan = planDirectoryImport(
      sheet(`${HEADER}\n0042,Nikhil,Patel,Gents,`),
      new Map(),
    );
    expect(plan.rows[0]?.sid).toBe("0042");
  });
});
