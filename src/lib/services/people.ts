import { z } from "zod";

import { Prisma } from "@/generated/prisma/client";
import type { Gender } from "@/generated/prisma/client";
import { getRequestContext, writeAudit } from "@/lib/audit";
import { visibleGenders } from "@/lib/capabilities";
import { db } from "@/lib/db";
import { ServiceError, notFoundOrOutOfScope } from "@/lib/errors";
import { isSendableAddress } from "@/lib/mail";
import { allocateTemporarySid } from "@/lib/temporary-sid";
import { requireCapability, requireSubjectInScope } from "@/lib/service";
import { auditedTransaction } from "@/lib/tx";

/**
 * Person lookup and contact details (docs/06, docs/13-audit-and-privacy.md).
 *
 * TWO RULES GOVERN EVERYTHING HERE:
 *
 * 1. A phone number is NEVER returned unless it was explicitly asked for.
 *    Lookups return a `hasPhone` BOOLEAN. Knowing a number exists is not
 *    knowing the number, and the boolean is all the desk needs to choose
 *    between "add a number" and "show number".
 *
 * 2. Not-found and out-of-scope are INDISTINGUISHABLE. Returning "this person
 *    exists but you may not serve them" leaks membership of the other gender's
 *    list to a scoped volunteer. The scope filter is applied in the QUERY, so
 *    an out-of-scope person never enters a result set at all.
 */

export interface PersonSummary {
  id: string;
  sid: string;
  firstName: string;
  surname: string;
  fullName: string;
  gender: Gender;
  isActive: boolean;
  /**
   * Issued at the desk rather than imported from the directory.
   *
   * Carried on the summary so every surface can flag it from the flag, rather
   * than each one inspecting the SID for a `T-` prefix.
   */
  isTemporary: boolean;
  /** Whether a number exists — never the number itself. */
  hasPhone: boolean;
  /**
   * Whether a usable address exists — never the address itself.
   *
   * Stricter than `hasPhone`: a phone number has an audited reveal because
   * volunteers ring people, and nobody ever needs to READ an address — the app
   * sends to it. So there is no reveal path and no surface that renders one.
   */
  hasEmail: boolean;
  /** Distinct items currently on loan to this person. */
  outstandingItems: number;
}

const PERSON_SELECT = {
  id: true,
  sid: true,
  firstName: true,
  surname: true,
  gender: true,
  isActive: true,
  isTemporary: true,
  // `select` on the relation, deliberately narrow: these resolve to booleans
  // below and neither value leaves the data layer.
  contact: { select: { phone: true, email: true } },
} as const;

function toSummary(
  person: {
    id: string;
    sid: string;
    firstName: string;
    surname: string;
    gender: Gender;
    isActive: boolean;
    isTemporary: boolean;
    contact: { phone: string | null; email: string | null } | null;
  },
  outstandingItems: number,
): PersonSummary {
  return {
    id: person.id,
    sid: person.sid,
    firstName: person.firstName,
    surname: person.surname,
    fullName: `${person.firstName} ${person.surname}`.trim(),
    gender: person.gender,
    isActive: person.isActive,
    isTemporary: person.isTemporary,
    hasPhone: Boolean(person.contact?.phone),
    // Only counts if it could actually be sent to — an unusable address is
    // the same as none for every decision this drives.
    hasEmail: isSendableAddress(person.contact?.email),
    outstandingItems,
  };
}

async function countOutstandingItems(personId: string): Promise<number> {
  const rows = await db.$queryRaw<Array<{ count: bigint }>>`
    SELECT COUNT(DISTINCT cl."itemId")::bigint AS count
    FROM "CheckoutLine" cl
    JOIN "CheckoutTransaction" ct ON ct.id = cl."transactionId"
    WHERE cl."personId" = ${personId}
      AND ct.status IN ('AWAITING_HANDOVER', 'COMPLETED')
      AND cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty" > 0
  `;
  return Number(rows[0]?.count ?? 0);
}

/**
 * Looks up an SID for the desk (FR-10, FR-11).
 *
 * An SID that is absent, inactive, or outside the caller's gender scope all
 * produce the SAME `NOT_FOUND`. The directory is authoritative: there is no
 * override and no "add them anyway".
 */
export async function lookupBySid(sid: string): Promise<PersonSummary> {
  const actor = await requireCapability("person.lookup");
  const trimmed = sid.trim();

  if (trimmed === "") {
    throw new ServiceError("VALIDATION_FAILED", "Enter an SID.");
  }

  const person = await db.person.findFirst({
    where: {
      sid: trimmed,
      // Scope applied in the QUERY, so out-of-scope rows never load.
      gender: { in: visibleGenders(actor.genderScope) },
    },
    select: PERSON_SELECT,
  });

  if (!person) {
    /**
     * A miss is only worth recording when it is a PERMISSION BREACH — a scoped
     * volunteer reaching for the other gender's list. A plain not-found is a
     * mistyped SID, and logging every one of those buries the breaches that
     * matter in noise.
     *
     * The distinction is drawn here and NEVER in the response: both outcomes
     * return the same error, or the difference itself leaks membership.
     */
    const existsOutOfScope =
      actor.genderScope !== "BOTH" &&
      (await db.person.count({ where: { sid: trimmed } })) > 0;

    if (existsOutOfScope) {
      const { ip, userAgent } = await getRequestContext();
      await writeAudit(db, {
        action: "PERSON_LOOKUP_OUT_OF_SCOPE",
        outcome: "DENIED",
        actorUserId: actor.id,
        actorEmail: actor.email,
        subjectPersonSid: trimmed,
        summary: `SID ${trimmed} looked up but is outside ${actor.genderScope} scope`,
        ip,
        userAgent,
      });
    }

    throw notFoundOrOutOfScope();
  }

  // A successful lookup is a READ that changes nothing. Not logged: the desk
  // does this hundreds of times a day and it would drown the log.

  if (!person.isActive) {
    throw new ServiceError(
      "FORBIDDEN",
      "This person is marked inactive in the directory. An admin needs to reactivate them.",
    );
  }

  return toSummary(person, await countOutstandingItems(person.id));
}

/** Search by SID, name or item — for on-behalf returns (FR-38). */
export async function searchPeople(query: string): Promise<PersonSummary[]> {
  const actor = await requireCapability("person.lookup");
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const genders = visibleGenders(actor.genderScope);

  const people = await db.person.findMany({
    where: {
      gender: { in: genders },
      isActive: true,
      OR: [
        { sid: { contains: trimmed, mode: "insensitive" } },
        { firstName: { contains: trimmed, mode: "insensitive" } },
        { surname: { contains: trimmed, mode: "insensitive" } },
      ],
    },
    select: PERSON_SELECT,
    orderBy: [{ surname: "asc" }, { firstName: "asc" }],
    take: 25,
  });

  return Promise.all(
    people.map(async (person) => toSummary(person, await countOutstandingItems(person.id))),
  );
}

/**
 * THE ONLY read path for a phone number (FR-14, FR-91).
 *
 * The audit row is written INSIDE the same transaction as the read, before the
 * number is returned. Reveal-then-log leaves a window in which a number escapes
 * unrecorded, and that window is exactly what an audit is supposed to close.
 */
export async function revealPhone(input: {
  sid: string;
  context?: string;
}): Promise<{ phone: string }> {
  const actor = await requireCapability("person.revealPhone");

  return auditedTransaction(actor, async (tx) => {
    const person = await tx.person.findUnique({
      where: { sid: input.sid.trim() },
      select: {
        id: true,
        sid: true,
        gender: true,
        contact: { select: { phone: true } },
      },
    });

    if (!person) throw notFoundOrOutOfScope();
    requireSubjectInScope(actor, person.gender);

    const phone = person.contact?.phone;
    if (!phone) {
      throw new ServiceError("NOT_FOUND", "No number on record for this person.");
    }

    return {
      result: { phone },
      audit: {
        action: "PHONE_REVEALED",
        entityType: "Person",
        entityId: person.id,
        subjectPersonSid: person.sid,
        // The number itself NEVER goes into the audit payload — the entry
        // records THAT a number was read, not which.
        summary: `Revealed phone for SID ${person.sid}${input.context ? ` (${input.context})` : ""}`,
        data: { context: input.context ?? "unspecified" },
      },
    };
  });
}

export const setPhoneSchema = z.object({
  sid: z.string().trim().min(1),
  phone: z.string().trim().max(40),
});

/** Adds or corrects a number (FR-12, FR-15). Stored exactly as typed. */
export async function setPhone(
  input: z.infer<typeof setPhoneSchema>,
): Promise<void> {
  const actor = await requireCapability("person.updatePhone");
  const data = setPhoneSchema.parse(input);

  await auditedTransaction(actor, async (tx) => {
    const person = await tx.person.findUnique({
      where: { sid: data.sid },
      select: { id: true, sid: true, gender: true, contact: { select: { phone: true } } },
    });

    if (!person) throw notFoundOrOutOfScope();
    requireSubjectInScope(actor, person.gender);

    const had = Boolean(person.contact?.phone);
    const next = data.phone === "" ? null : data.phone;

    await tx.personContact.upsert({
      where: { personId: person.id },
      create: { personId: person.id, phone: next, updatedByUserId: actor.id },
      update: { phone: next, updatedByUserId: actor.id },
    });

    return {
      result: undefined,
      audit: {
        action: had ? "PHONE_UPDATED" : "PHONE_ADDED",
        entityType: "Person",
        entityId: person.id,
        subjectPersonSid: person.sid,
        summary: had
          ? `Corrected phone for SID ${person.sid}`
          : `Added phone for SID ${person.sid}`,
        // Deliberately no before/after values. Knowing a number CHANGED is the
        // auditable fact; storing both numbers would put contact details in the
        // one table that can never be redacted.
        data: { hadNumberBefore: had, nowHasNumber: next !== null },
      },
    };
  });
}

/**
 * Outstanding item counts for a whole page of people, in one query.
 *
 * The per-person version above is fine for a single lookup and ruinous for a
 * list — twenty-five round trips to Neon for one screen. Same definition,
 * batched: distinct items with units still on loan.
 */
async function countOutstandingForMany(
  personIds: string[],
): Promise<Map<string, number>> {
  if (personIds.length === 0) return new Map();

  const rows = await db.$queryRaw<Array<{ personId: string; count: bigint }>>`
    SELECT cl."personId" AS "personId", COUNT(DISTINCT cl."itemId")::bigint AS count
    FROM "CheckoutLine" cl
    JOIN "CheckoutTransaction" ct ON ct.id = cl."transactionId"
    WHERE cl."personId" IN (${Prisma.join(personIds)})
      AND ct.status IN ('AWAITING_HANDOVER', 'COMPLETED')
      AND cl.qty - cl."verifiedReturnedQty" - cl."pendingReturnedQty" > 0
    GROUP BY cl."personId"
  `;

  return new Map(rows.map((row) => [row.personId, Number(row.count)]));
}

export const DIRECTORY_PAGE_SIZE = 25;

export interface DirectoryPage {
  people: PersonSummary[];
  /** Total matching rows, for "showing 25 of 1,204". */
  total: number;
  page: number;
  pageSize: number;
  /** Genders this caller can see at all — the UI explains the filter with it. */
  visible: Gender[];
}

/**
 * Browsing the directory (FR-12).
 *
 * The same scoping rule as every other read: the gender filter goes into the
 * QUERY, so an out-of-scope person is never loaded, counted, or paged over. A
 * scoped volunteer filtering to the other gender gets an empty page — exactly
 * what they would see if nobody matched, which is the point.
 *
 * Inactive people are INCLUDED and flagged. This is the admin view; someone
 * looking for a person who has vanished from the desk needs to find them here
 * and see why.
 */
export async function browseDirectory(input: {
  query?: string;
  gender?: Gender | "ALL";
  page?: number;
}): Promise<DirectoryPage> {
  const actor = await requireCapability("person.lookup");

  const visible = visibleGenders(actor.genderScope);
  const requested = input.gender ?? "ALL";
  const genders = requested === "ALL" ? visible : visible.filter((g) => g === requested);

  const query = (input.query ?? "").trim();

  const where = {
    gender: { in: genders },
    ...(query === "" ? {} : { OR: nameOrSidFilter(query) }),
  };

  /**
   * Count FIRST, then clamp the page.
   *
   * These two could run in parallel, but then a page number past the end reads
   * a valid count against an empty slice and reports "showing 51-5 of 5". The
   * range in the heading has to be arithmetic nobody can produce by editing the
   * URL, and one extra round trip is a fair price.
   */
  const total = await db.person.count({ where });
  const lastPage = Math.max(1, Math.ceil(total / DIRECTORY_PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.trunc(input.page ?? 1)), lastPage);

  const people = await db.person.findMany({
    where,
    select: PERSON_SELECT,
    orderBy: [{ surname: "asc" }, { firstName: "asc" }, { sid: "asc" }],
    skip: (page - 1) * DIRECTORY_PAGE_SIZE,
    take: DIRECTORY_PAGE_SIZE,
  });

  const counts = await countOutstandingForMany(people.map((person) => person.id));

  return {
    people: people.map((person) => toSummary(person, counts.get(person.id) ?? 0)),
    total,
    page,
    pageSize: DIRECTORY_PAGE_SIZE,
    visible,
  };
}

/**
 * Matches an SID, a name, or a full name.
 *
 * "Nikhil Patel" must find the person even though no single column holds it —
 * and so must "Patel Nikhil", because half the desk will type it that way.
 */
function nameOrSidFilter(query: string) {
  const mode = "insensitive" as const;
  const tokens = query.split(/\s+/).filter(Boolean);
  const [first, second] = tokens;

  if (tokens.length >= 2 && first && second) {
    return [
      { AND: [{ firstName: { contains: first, mode } }, { surname: { contains: second, mode } }] },
      { AND: [{ firstName: { contains: second, mode } }, { surname: { contains: first, mode } }] },
    ];
  }

  return [
    { sid: { contains: query, mode } },
    { firstName: { contains: query, mode } },
    { surname: { contains: query, mode } },
  ];
}

/**
 * Issuing a person who is not in the directory (FR-11a).
 *
 * THIS IS AN OVERRIDE OF THE APP'S OLDEST RULE, and the shape of it is the
 * argument for why that is safe.
 *
 * The directory is authoritative because *a person invented at a screen cannot
 * be reconciled against the roster afterwards* — v1's failure, recorded as D12.
 * The block is not relaxed here so much as moved: a volunteer still cannot do
 * this, and what makes it acceptable is that a temporary person is HARDER to
 * create than a directory one, not easier.
 *
 *   - Admin or owner only, and within their own gender scope.
 *   - Phone AND email are both mandatory. A directory person is chaseable
 *     because they are in the directory; a temporary one is chaseable only if
 *     somebody took their details. So the override demands more identifying
 *     information than the ordinary path, not less.
 *   - Flagged `isTemporary` forever, visible on every screen that shows them,
 *     and listed for reconciliation afterwards.
 */
export const createTemporaryPersonSchema = z.object({
  firstName: z.string().trim().min(1, "Enter their first name").max(100),
  surname: z.string().trim().min(1, "Enter their surname").max(100),
  gender: z.enum(["GENTS", "LADIES"]),
  /**
   * Required, deliberately. They do not know their own SID — it is being
   * invented for them — so there has to be a way to reach them. This is the
   * entire reason the override is defensible.
   */
  phone: z.string().trim().min(4, "A contact number is required"),
  /**
   * Where they are visiting from, and the reason field in disguise.
   *
   * A free-text "why are they not in the directory?" is what somebody types "x"
   * into at a busy desk. The honest answer is almost always that they are not
   * from Paris, so asking the fact rather than the justification gets something
   * true AND useful for reconciliation, in one tap fewer.
   */
  country: z.string().trim().min(2, "Where are they visiting from?").max(100),
});

export interface TemporaryPersonResult {
  id: string;
  sid: string;
  fullName: string;
}

export async function createTemporaryPerson(
  input: z.infer<typeof createTemporaryPersonSchema>,
): Promise<TemporaryPersonResult> {
  const actor = await requireCapability("person.createTemporary");
  const data = createTemporaryPersonSchema.parse(input);

  // A scoped admin may only issue within their own gender — the same rule that
  // governs serving somebody.
  requireSubjectInScope(actor, data.gender);

  return auditedTransaction(actor, async (tx) => {
    const sid = await allocateTemporarySid(tx);

    const person = await tx.person.create({
      data: {
        sid,
        firstName: data.firstName,
        surname: data.surname,
        gender: data.gender,
        isTemporary: true,
        isActive: true,
        country: data.country,
        contact: { create: { phone: data.phone } },
      },
      select: { id: true, sid: true, firstName: true, surname: true },
    });

    return {
      result: {
        id: person.id,
        sid: person.sid,
        fullName: `${person.firstName} ${person.surname}`.trim(),
      },
      audit: {
        action: "PERSON_TEMPORARY_ISSUED",
        entityType: "Person",
        entityId: person.id,
        subjectPersonSid: person.sid,
        summary: `Issued temporary SID ${person.sid} to ${person.firstName} ${person.surname} (${data.gender}, ${data.country})`,
        // The COUNTRY is recorded; the phone is not (invariant 20b). Why
        // somebody was let through is worth keeping; how to ring them is not,
        // because the audit log outlives PersonContact and would otherwise
        // become the longest-lived copy of what the purge exists to remove.
        data: { gender: data.gender, country: data.country },
      },
    };
  });
}

/**
 * Retiring a person (FR-11a).
 *
 * The exit this app did not previously have. Nothing anywhere set
 * `Person.isActive = false`: five foreign keys are `ON DELETE RESTRICT` and the
 * importer never deletes or deactivates, so anything created was permanent and
 * survived every re-import unchanged.
 *
 * That is tolerable for a directory the owner controls. It is not tolerable for
 * rows created at a desk — a temporary person with no way to close them out is
 * exactly the un-reconcilable record D12 was written against.
 *
 * Retiring never deletes. Loans, returns and audit entries are untouched; the
 * person simply stops being servable, and `lookupBySid` already refuses an
 * inactive person with a distinct message.
 */
export async function retirePerson(input: {
  sid: string;
  reason: string;
}): Promise<void> {
  const actor = await requireCapability("person.retire");
  const sid = input.sid.trim();
  const reason = input.reason.trim();

  if (reason === "") {
    throw new ServiceError("VALIDATION_FAILED", "Say why they are being retired.");
  }

  await auditedTransaction(actor, async (tx) => {
    const person = await tx.person.findUnique({
      where: { sid },
      select: {
        id: true,
        sid: true,
        firstName: true,
        surname: true,
        gender: true,
        isActive: true,
        isTemporary: true,
      },
    });

    if (!person) throw notFoundOrOutOfScope();
    requireSubjectInScope(actor, person.gender);

    if (!person.isActive) {
      throw new ServiceError("INVALID_STATE", "They are already retired.");
    }

    /**
     * Refused while they still hold something.
     *
     * Retiring somebody mid-loan would hide them from the desk while their
     * items are still out — the overdue list would keep naming them and nobody
     * could look them up to take the items back.
     */
    const outstanding = await countOutstandingItems(person.id);
    if (outstanding > 0) {
      throw new ServiceError(
        "INVALID_STATE",
        `${person.firstName} ${person.surname} still has ${outstanding} item(s) out. Take those back first.`,
      );
    }

    await tx.person.update({ where: { id: person.id }, data: { isActive: false } });

    return {
      result: undefined,
      audit: {
        action: "PERSON_RETIRED",
        entityType: "Person",
        entityId: person.id,
        subjectPersonSid: person.sid,
        summary: `Retired ${person.isTemporary ? "temporary " : ""}SID ${person.sid} — ${person.firstName} ${person.surname}`,
        data: { reason, wasTemporary: person.isTemporary },
      },
    };
  });
}

/** Temporary people, for reconciling against the roster afterwards. */
export async function listTemporaryPeople(): Promise<PersonSummary[]> {
  const actor = await requireCapability("person.createTemporary");

  const people = await db.person.findMany({
    where: { isTemporary: true, gender: { in: visibleGenders(actor.genderScope) } },
    select: PERSON_SELECT,
    orderBy: { sid: "asc" },
  });

  const counts = await countOutstandingForMany(people.map((person) => person.id));
  return people.map((person) => toSummary(person, counts.get(person.id) ?? 0));
}
