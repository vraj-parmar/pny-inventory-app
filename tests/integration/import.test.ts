import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * The directory import, which touches every person in the database.
 *
 * It had no test at all, and it has just been rewritten from a `person.update`
 * per row into one `UPDATE … FROM UNNEST(…)` per chunk — ~49,000 round trips
 * down to about a hundred. That is the right change on a database billed by
 * compute-time, but raw SQL bypasses everything Prisma would have checked:
 * column names, the `Gender` enum cast, the conflict target, `updatedAt` being
 * NOT NULL with no default.
 *
 * So this asserts the OUTCOME, not the statement. Every case below is something
 * the set-based version could get silently wrong while still reporting success:
 * a name that does not change, a phone written to the wrong person, a duplicate
 * contact row, an enum that lands as text.
 */

const TEST_USER_ID = "test-user-import";

vi.mock("@/lib/auth", () => ({
  auth: async () => {
    const { sessionForUser } = await import("./support/auth-mock");
    return sessionForUser(TEST_USER_ID);
  },
  signIn: async () => undefined,
  signOut: async () => undefined,
  handlers: {},
}));

const { db } = await import("@/lib/db");
const { applyDirectoryImport, previewDirectoryImport } = await import(
  "@/lib/services/import"
);

const SUFFIX = Date.now().toString(36);
const sid = (n: string) => `I${n}${SUFFIX}`;

/** A CSV upload in the shape the parser accepts. */
function upload(rows: Array<[string, string, string, string, string]>): File {
  const csv = [
    "SID,FirstName,Surname,Gender,Phone",
    ...rows.map((r) => r.join(",")),
  ].join("\n");
  return new File([csv], "directory.csv", { type: "text/csv" });
}

async function personBySid(s: string) {
  return db.person.findUnique({
    where: { sid: s },
    select: {
      id: true,
      firstName: true,
      surname: true,
      gender: true,
      importedAt: true,
      contact: { select: { phone: true, updatedAt: true } },
    },
  });
}

beforeAll(async () => {
  await db.user.upsert({
    where: { id: TEST_USER_ID },
    create: {
      id: TEST_USER_ID,
      email: `import-${SUFFIX}@example.invalid`,
      role: "OWNER",
      genderScope: "BOTH",
      isActive: true,
    },
    update: { role: "OWNER", genderScope: "BOTH", isActive: true },
  });

  // Two people who already exist: one with a phone, one without.
  await db.person.create({
    data: {
      sid: sid("OLD"),
      firstName: "Stale",
      surname: "Name",
      gender: "GENTS",
      contact: { create: { phone: "+33 6 00 00 00 01" } },
    },
  });
  await db.person.create({
    data: { sid: sid("NOPHONE"), firstName: "No", surname: "Phone", gender: "LADIES" },
  });
});

afterAll(async () => {
  const people = await db.person.findMany({
    where: { sid: { endsWith: SUFFIX } },
    select: { id: true },
  });
  const ids = people.map((p) => p.id);
  await db.personContact.deleteMany({ where: { personId: { in: ids } } });
  await db.person.deleteMany({ where: { id: { in: ids } } });
  await db.user.deleteMany({ where: { id: TEST_USER_ID } });
  await db.$disconnect();
});

describe("the dry run", () => {
  it("classifies every row without writing anything", async () => {
    const plan = await previewDirectoryImport(
      upload([
        [sid("OLD"), "Fresh", "Name", "Gents", "+33 6 00 00 00 99"],
        [sid("NEW"), "Brand", "New", "Ladies", "+33 6 00 00 00 02"],
      ]),
    );

    expect(plan.errors).toHaveLength(0);
    expect(plan.counts.update).toBe(1);
    expect(plan.counts.create).toBe(1);

    // Nothing was applied.
    expect((await personBySid(sid("OLD")))!.firstName).toBe("Stale");
    expect(await personBySid(sid("NEW"))).toBeNull();
  });
});

describe("applying it", () => {
  it("creates, updates and leaves the rest alone", async () => {
    const result = await applyDirectoryImport(
      upload([
        // Changed name and phone.
        [sid("OLD"), "Fresh", "Name", "Gents", "+33 6 00 00 00 99"],
        // New person, with a phone.
        [sid("NEW"), "Brand", "New", "Ladies", "+33 6 00 00 00 02"],
        // Existing, unchanged, and still has no phone.
        [sid("NOPHONE"), "No", "Phone", "Ladies", ""],
      ]),
      "directory.csv",
    );

    expect(result.created).toBe(1);
    expect(result.updated).toBe(1);

    /**
     * The UPDATE … FROM UNNEST has to match on sid and write the right row.
     * Getting the array order wrong would put one person's name on another's
     * record and still report success.
     */
    const old = await personBySid(sid("OLD"));
    expect(old!.firstName).toBe("Fresh");
    expect(old!.gender).toBe("GENTS");
    expect(old!.importedAt).not.toBeNull();
    // The phone was REPLACED, not added alongside.
    expect(old!.contact?.phone).toBe("+33 6 00 00 00 99");

    const created = await personBySid(sid("NEW"));
    expect(created!.firstName).toBe("Brand");
    // The enum cast landed as a real Gender, not text.
    expect(created!.gender).toBe("LADIES");
    expect(created!.contact?.phone).toBe("+33 6 00 00 00 02");
  });

  it("gives everyone a contact row, even with no number", async () => {
    // `hasPhone` is a non-null check on the column, not a missing-row check, so
    // a person with no number still needs the row to exist.
    const none = await personBySid(sid("NOPHONE"));
    expect(none!.contact).not.toBeNull();
    expect(none!.contact?.phone).toBeNull();
  });

  it("keeps exactly one contact row per person", async () => {
    // ON CONFLICT ("personId") is what stops a re-import duplicating these.
    // personId is the primary key, so a wrong conflict target would throw
    // rather than duplicate — but assert the count, not the absence of an error.
    for (const s of [sid("OLD"), sid("NEW"), sid("NOPHONE")]) {
      const person = await personBySid(s);
      const rows = await db.personContact.count({ where: { personId: person!.id } });
      expect(rows, `${s} should have exactly one contact row`).toBe(1);
    }
  });

  it("is idempotent — the same file twice changes nothing the second time", async () => {
    const file = () =>
      upload([
        [sid("OLD"), "Fresh", "Name", "Gents", "+33 6 00 00 00 99"],
        [sid("NEW"), "Brand", "New", "Ladies", "+33 6 00 00 00 02"],
      ]);

    const second = await applyDirectoryImport(file(), "directory.csv");
    expect(second.created).toBe(0);
    expect(second.updated).toBe(0);
    expect(second.unchanged).toBe(2);

    const old = await personBySid(sid("OLD"));
    expect(old!.firstName).toBe("Fresh");
    expect(old!.contact?.phone).toBe("+33 6 00 00 00 99");
  });

  it("updates a whole chunk, not just its first row", async () => {
    /**
     * The chunk size is 500 and the array-based UPDATE is the part most likely
     * to silently touch only some rows. Import a batch, change every one of
     * them, re-import, and assert that ALL of them moved.
     */
    const batch = Array.from({ length: 60 }, (_, i) => i);

    await applyDirectoryImport(
      upload(
        batch.map(
          (i) =>
            [sid(`B${i}`), "Batch", `Before${i}`, "Gents", `+33 6 00 01 ${String(i).padStart(2, "0")}`] as [
              string,
              string,
              string,
              string,
              string,
            ],
        ),
      ),
      "batch.csv",
    );

    const applied = await applyDirectoryImport(
      upload(
        batch.map(
          (i) =>
            [sid(`B${i}`), "Batch", `After${i}`, "Ladies", `+33 6 00 02 ${String(i).padStart(2, "0")}`] as [
              string,
              string,
              string,
              string,
              string,
            ],
        ),
      ),
      "batch.csv",
    );
    expect(applied.updated).toBe(60);

    const rows = await db.person.findMany({
      where: { sid: { in: batch.map((i) => sid(`B${i}`)) } },
      select: { sid: true, surname: true, gender: true, contact: { select: { phone: true } } },
    });
    expect(rows).toHaveLength(60);
    for (const row of rows) {
      expect(row.surname, `${row.sid} was not updated`).toMatch(/^After/);
      expect(row.gender).toBe("LADIES");
      expect(row.contact?.phone).toMatch(/\+33 6 00 02/);
    }
  });
});

describe("the audit row", () => {
  it("carries counts, and never a name or a number", async () => {
    const rows = await db.auditLog.findMany({
      where: { action: "IMPORT_RUN", actorUserId: TEST_USER_ID },
      orderBy: { at: "desc" },
      take: 10,
      select: { summary: true, data: true },
    });
    expect(rows.length).toBeGreaterThan(0);

    const blob = JSON.stringify(rows);
    // AuditLog outlives PersonContact, so anything written here survives the
    // purge and can never be redacted (invariant 20b).
    expect(blob).not.toContain("+33 6");
    expect(blob).not.toContain("Fresh");
    expect(blob).not.toContain("Brand");
    expect(rows[0]!.summary).toMatch(/created|updated|unchanged/);
  });
});
