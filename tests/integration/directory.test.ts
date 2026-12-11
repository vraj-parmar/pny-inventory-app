import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Browsing the directory, through the REAL service.
 *
 * The point of these tests is the scope boundary. A gents-scoped volunteer must
 * not be able to reach the ladies' list by editing the URL, by paging past the
 * end, or by counting rows they cannot see — a total that includes them is
 * itself a leak (docs/spec/12-access-control.md).
 */

const session = vi.hoisted(() => ({ userId: "" }));

vi.mock("@/lib/auth", () => ({
  /**
   * Reads the user row, exactly as the adapter's Session ⋈ User join does, so
   * switching `session.userId` — or changing a role mid-test — takes effect on
   * the next call.
   */
  auth: async () => {
    const { sessionForUser } = await import("./support/auth-mock");
    return sessionForUser(session.userId);
  },
  signIn: async () => undefined,
  signOut: async () => undefined,
  handlers: {},
}));

const { db } = await import("@/lib/db");
const { browseDirectory, DIRECTORY_PAGE_SIZE } = await import("@/lib/services/people");

const SUFFIX = Date.now().toString(36);
const BOTH_USER = `test-dir-both-${SUFFIX}`;
const GENTS_USER = `test-dir-gents-${SUFFIX}`;

/** A surname unique to this run, so counts are exact rather than approximate. */
const SURNAME = `Zzdir${SUFFIX}`;
const personIds: string[] = [];

beforeAll(async () => {
  for (const [id, genderScope] of [
    [BOTH_USER, "BOTH"],
    [GENTS_USER, "GENTS"],
  ] as const) {
    await db.user.upsert({
      where: { id },
      create: {
        id,
        email: `${id}@example.invalid`,
        role: "VOLUNTEER",
        genderScope,
        isActive: true,
      },
      update: { role: "VOLUNTEER", genderScope, isActive: true },
    });
  }

  // Enough gents to page, plus ladies that a scoped caller must never see.
  for (let i = 0; i < DIRECTORY_PAGE_SIZE + 3; i++) {
    const person = await db.person.create({
      data: {
        sid: `T-DIR-G-${SUFFIX}-${i}`,
        firstName: `Gent${String(i).padStart(2, "0")}`,
        surname: SURNAME,
        gender: "GENTS",
      },
    });
    personIds.push(person.id);
  }

  for (let i = 0; i < 4; i++) {
    const person = await db.person.create({
      data: {
        sid: `T-DIR-L-${SUFFIX}-${i}`,
        firstName: `Lady${i}`,
        surname: SURNAME,
        gender: "LADIES",
      },
    });
    personIds.push(person.id);
  }

  // One with a number and one without, to prove hasPhone is a boolean either way.
  const withPhone = await db.person.create({
    data: {
      sid: `T-DIR-P-${SUFFIX}`,
      firstName: "Phoned",
      surname: SURNAME,
      gender: "GENTS",
      contact: { create: { phone: "+33 6 12 34 56 78" } },
    },
  });
  personIds.push(withPhone.id);

  const inactive = await db.person.create({
    data: {
      sid: `T-DIR-X-${SUFFIX}`,
      firstName: "Retired",
      surname: SURNAME,
      gender: "GENTS",
      isActive: false,
    },
  });
  personIds.push(inactive.id);
});

afterAll(async () => {
  await db.personContact.deleteMany({ where: { personId: { in: personIds } } });
  await db.person.deleteMany({ where: { id: { in: personIds } } });
  await db.user.deleteMany({ where: { id: { in: [BOTH_USER, GENTS_USER] } } });
  await db.$disconnect();
});

function as(userId: string): void {
  session.userId = userId;
}

const GENTS_COUNT = DIRECTORY_PAGE_SIZE + 3 + 2; // + phoned + inactive
const LADIES_COUNT = 4;

describe("gender scope", () => {
  it("never returns the other gender, even when explicitly asked for", async () => {
    as(GENTS_USER);

    const result = await browseDirectory({ query: SURNAME, gender: "LADIES" });

    // Empty, not an error: refusing differently to "nobody matched" would tell
    // a scoped volunteer that the other list exists and has people in it.
    expect(result.people).toHaveLength(0);
    expect(result.total).toBe(0);
  });

  it("counts only what the caller can see", async () => {
    as(GENTS_USER);
    const scoped = await browseDirectory({ query: SURNAME });

    as(BOTH_USER);
    const full = await browseDirectory({ query: SURNAME });

    expect(scoped.total).toBe(GENTS_COUNT);
    expect(full.total).toBe(GENTS_COUNT + LADIES_COUNT);
    // A total that included the ladies would leak their number without ever
    // showing a row.
    expect(scoped.total).toBeLessThan(full.total);
  });

  it("reports which genders the caller can see at all", async () => {
    as(GENTS_USER);
    expect((await browseDirectory({})).visible).toEqual(["GENTS"]);

    as(BOTH_USER);
    expect((await browseDirectory({})).visible).toEqual(["GENTS", "LADIES"]);
  });

  it("keeps every page inside the scope", async () => {
    as(GENTS_USER);

    const first = await browseDirectory({ query: SURNAME, page: 1 });
    const second = await browseDirectory({ query: SURNAME, page: 2 });

    expect([...first.people, ...second.people].every((p) => p.gender === "GENTS")).toBe(
      true,
    );
  });
});

describe("paging", () => {
  it("clamps a page past the end instead of reporting an impossible range", async () => {
    as(BOTH_USER);

    const result = await browseDirectory({ query: SURNAME, page: 9999 });
    const lastPage = Math.ceil(result.total / result.pageSize);

    expect(result.page).toBe(lastPage);
    expect(result.people.length).toBeGreaterThan(0);
  });

  it("clamps a zero or negative page", async () => {
    as(BOTH_USER);

    expect((await browseDirectory({ query: SURNAME, page: 0 })).page).toBe(1);
    expect((await browseDirectory({ query: SURNAME, page: -5 })).page).toBe(1);
  });

  it("does not repeat anyone across pages", async () => {
    as(BOTH_USER);

    const first = await browseDirectory({ query: SURNAME, page: 1 });
    const second = await browseDirectory({ query: SURNAME, page: 2 });
    const sids = [...first.people, ...second.people].map((person) => person.sid);

    expect(new Set(sids).size).toBe(sids.length);
  });
});

describe("search", () => {
  it("finds a full name typed in either order", async () => {
    as(BOTH_USER);

    const forwards = await browseDirectory({ query: `Lady0 ${SURNAME}` });
    const backwards = await browseDirectory({ query: `${SURNAME} Lady0` });

    expect(forwards.people[0]?.sid).toBe(`T-DIR-L-${SUFFIX}-0`);
    expect(backwards.people[0]?.sid).toBe(`T-DIR-L-${SUFFIX}-0`);
  });

  it("finds an SID", async () => {
    as(BOTH_USER);

    const result = await browseDirectory({ query: `T-DIR-P-${SUFFIX}` });
    expect(result.people).toHaveLength(1);
    expect(result.people[0]?.firstName).toBe("Phoned");
  });

  it("includes inactive people and flags them", async () => {
    as(BOTH_USER);

    const result = await browseDirectory({ query: `T-DIR-X-${SUFFIX}` });

    // The admin view is where someone goes to find out WHY a person vanished
    // from the desk. Hiding them here just moves the question elsewhere.
    expect(result.people[0]?.isActive).toBe(false);
  });
});

describe("privacy", () => {
  it("returns whether a number exists and never the number", async () => {
    as(BOTH_USER);

    const result = await browseDirectory({ query: `T-DIR-P-${SUFFIX}` });
    const phoned = result.people[0];

    expect(phoned?.hasPhone).toBe(true);
    // The only read path is the audited reveal — nothing on this list carries a
    // number, whatever the caller's role.
    expect(JSON.stringify(result)).not.toContain("+33");
    expect(JSON.stringify(result)).not.toContain("12 34 56 78");
  });
});
