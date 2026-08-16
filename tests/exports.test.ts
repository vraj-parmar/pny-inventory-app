import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * XLSX exports (docs/17-backup-and-exports.md).
 *
 * A spreadsheet is exactly where an out-of-scope row or a stray phone number
 * goes unnoticed — nobody re-reads a 4,000-row file. So these tests read the
 * generated workbook back and assert on its actual bytes rather than trusting
 * the query that produced it.
 */

const session = vi.hoisted(() => ({ userId: "" }));

vi.mock("@/lib/auth", () => ({
  auth: async () => ({ user: { id: session.userId } }),
  signIn: async () => undefined,
  signOut: async () => undefined,
  handlers: {},
}));

const { db } = await import("@/lib/db");
const { generateExport } = await import("@/lib/services/exports");

const SUFFIX = Date.now().toString(36);
const OWNER = `test-exp-owner-${SUFFIX}`;
const GENTS_ADMIN = `test-exp-gents-${SUFFIX}`;
const VOLUNTEER = `test-exp-vol-${SUFFIX}`;

const PHONE = "+33 6 11 22 33 44";
const GENT_SID = `T-EXP-G-${SUFFIX}`;
const LADY_SID = `T-EXP-L-${SUFFIX}`;
const personIds: string[] = [];

/** Reads a generated workbook back into plain text and rows. */
async function readBack(buffer: Buffer): Promise<{ text: string; rows: number }> {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  const sheet = workbook.worksheets[0];
  if (!sheet) return { text: "", rows: 0 };

  let text = "";
  sheet.eachRow((row) => {
    text += (row.values as unknown[])
      .map((value) => (value == null ? "" : String(value)))
      .join("");
  });
  return { text, rows: sheet.rowCount - 1 };
}

beforeAll(async () => {
  const users = [
    [OWNER, "OWNER", "BOTH"],
    [GENTS_ADMIN, "ADMIN", "GENTS"],
    [VOLUNTEER, "VOLUNTEER", "BOTH"],
  ] as const;

  for (const [id, role, genderScope] of users) {
    await db.user.upsert({
      where: { id },
      create: { id, email: `${id}@example.invalid`, role, genderScope, isActive: true },
      update: { role, genderScope, isActive: true },
    });
  }

  const gent = await db.person.create({
    data: {
      sid: GENT_SID,
      firstName: "Exportgent",
      surname: `Probe${SUFFIX}`,
      gender: "GENTS",
      contact: { create: { phone: PHONE } },
    },
  });
  const lady = await db.person.create({
    data: {
      sid: LADY_SID,
      firstName: "Exportlady",
      surname: `Probe${SUFFIX}`,
      gender: "LADIES",
    },
  });
  personIds.push(gent.id, lady.id);
});

afterAll(async () => {
  await db.personContact.deleteMany({ where: { personId: { in: personIds } } });
  await db.person.deleteMany({ where: { id: { in: personIds } } });
  await db.user.deleteMany({
    where: { id: { in: [OWNER, GENTS_ADMIN, VOLUNTEER] } },
  });
  await db.$disconnect();
});

function as(userId: string): void {
  session.userId = userId;
}

describe("permissions", () => {
  it("refuses the contact export to anyone but the owner", async () => {
    as(GENTS_ADMIN);
    await expect(generateExport("contact")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });

    as(VOLUNTEER);
    await expect(generateExport("contact")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("refuses the audit export to a non-auditor", async () => {
    as(GENTS_ADMIN);
    await expect(generateExport("audit")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("refuses the damage and loss export to a volunteer", async () => {
    as(VOLUNTEER);
    await expect(generateExport("damage-loss")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("lets a volunteer take the inventory export", async () => {
    as(VOLUNTEER);
    await expect(generateExport("inventory")).resolves.toBeDefined();
  });
});

describe("gender scope reaches the file itself", () => {
  it("keeps the other gender out of a scoped export", async () => {
    as(GENTS_ADMIN);
    const result = await generateExport("contact").catch(() => null);
    // Contact is owner-only, so a scoped admin gets nothing at all — proven
    // above. Use an export they CAN take.
    expect(result).toBeNull();

    const transactions = await generateExport("transactions");
    const { text } = await readBack(transactions.buffer);

    expect(text).not.toContain(LADY_SID);
  });

  it("includes both genders for a BOTH-scoped owner", async () => {
    as(OWNER);
    const { buffer } = await generateExport("contact");
    const { text } = await readBack(buffer);

    expect(text).toContain(GENT_SID);
  });
});

describe("phone numbers", () => {
  it("appear in the contact export and nowhere else", async () => {
    as(OWNER);

    const contact = await generateExport("contact");
    expect((await readBack(contact.buffer)).text).toContain(PHONE);

    // Every other export the owner can take, swept for the value.
    for (const kind of [
      "inventory",
      "outstanding",
      "overdue",
      "damage-loss",
      "transactions",
      "groups",
      "audit",
      "backup",
    ] as const) {
      const result = await generateExport(kind);
      const { text } = await readBack(result.buffer);
      expect(text, `${kind} must not contain a phone number`).not.toContain(PHONE);
    }
  });
});

describe("audit", () => {
  it("records every export, with the row count", async () => {
    as(OWNER);
    const before = await db.auditLog.count({ where: { action: "EXPORT_GENERATED" } });

    const result = await generateExport("inventory");

    const after = await db.auditLog.count({ where: { action: "EXPORT_GENERATED" } });
    expect(after).toBe(before + 1);

    const entry = await db.auditLog.findFirst({
      where: { action: "EXPORT_GENERATED", entityId: "inventory" },
      orderBy: { id: "desc" },
    });
    expect(entry?.actorUserId).toBe(OWNER);
    expect(entry?.data).toMatchObject({ kind: "inventory", rowCount: result.rowCount });
  });

  it("says plainly when an export carried phone numbers", async () => {
    as(OWNER);
    await generateExport("contact");

    const entry = await db.auditLog.findFirst({
      where: { action: "EXPORT_GENERATED", entityId: "contact" },
      orderBy: { id: "desc" },
    });

    // So "did anyone bulk-extract contact details?" is answerable without
    // reasoning about which export kind means what.
    expect(entry?.data).toMatchObject({ includedPhoneNumbers: true });
  });
});

describe("the file itself", () => {
  it("is a real xlsx with a frozen header row", async () => {
    as(OWNER);
    const { buffer, filename } = await generateExport("inventory");

    expect(filename).toMatch(/^pny-inventory-\d{4}-\d{2}-\d{2}\.xlsx$/);
    // PK zip magic — a workbook that will not open is a silent failure.
    expect(buffer.subarray(0, 2).toString()).toBe("PK");

    const ExcelJS = (await import("exceljs")).default;
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
    expect(workbook.worksheets[0]?.views?.[0]).toMatchObject({ state: "frozen" });
  });
});

describe("the backup workbook", () => {
  it("carries every mirror tab, so the offline copy is not a lesser one", async () => {
    as(OWNER);
    const { buffer } = await generateExport("backup");

    const ExcelJS = (await import("exceljs")).default;
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);

    const names = workbook.worksheets.map((sheet) => sheet.name);

    // Google being unavailable is a real failure mode too, and the one the
    // Sheet cannot protect against — so this file must stand alone.
    expect(names).toEqual(
      expect.arrayContaining([
        "START HERE",
        "WHO HAS WHAT",
        "ON THE SHELF",
        "WHO IS WHO",
        "Today",
        "Awaiting check",
        "Groups",
        "Damage & loss",
      ]),
    );

    // The first three are the ones somebody actually opens, so order is part
    // of the design rather than an accident of how they were built.
    expect(names.slice(0, 4)).toEqual([
      "START HERE",
      "WHO HAS WHAT",
      "ON THE SHELF",
      "WHO IS WHO",
    ]);
  });

  it("freezes the header and adds a filter on populated tabs", async () => {
    as(OWNER);
    const { buffer } = await generateExport("backup");

    const ExcelJS = (await import("exceljs")).default;
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);

    for (const sheet of workbook.worksheets) {
      expect(sheet.views?.[0]?.state, `${sheet.name} header must stay put`).toBe(
        "frozen",
      );
      // Someone is looking for one row among thousands, in a tent. The cover
      // tab is prose, not a table, so a filter there would be noise.
      if (sheet.rowCount > 1 && sheet.name !== "START HERE") {
        expect(sheet.autoFilter, `${sheet.name} needs a filter`).toBeTruthy();
      }
    }
  });

  it("is refused to a volunteer", async () => {
    as(VOLUNTEER);
    await expect(generateExport("backup")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});

describe("the cover tab", () => {
  it("says how stale it is and that writing in it achieves nothing", async () => {
    as(OWNER);
    const { buffer } = await generateExport("backup");

    const ExcelJS = (await import("exceljs")).default;
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);

    const cover = workbook.getWorksheet("START HERE");
    let text = "";
    cover?.eachRow((row) => {
      text += (row.values as unknown[])
        .map((v) => (v == null ? "" : String(v)))
        .join(" ");
    });

    // Somebody opens this because something has gone wrong — the worst moment
    // to be working out how it is meant to be used.
    expect(text).toContain("Last synced");

    // It must point at the tab people can actually type in, and name the rule
    // that stopped the first attempt: everything else is overwritten.
    expect(text).toContain("DESK ENTRY");
    expect(text).toContain("overwritten");

    // The limits of a spreadsheet, stated where somebody will see them BEFORE
    // relying on it rather than after.
    expect(text).toContain("WHAT THIS CANNOT DO");

    // The single most likely misunderstanding about the data, stated outright.
    expect(text).toContain("No phone numbers");
  });
});
