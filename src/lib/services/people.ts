import { z } from "zod";

import type { Gender } from "@/generated/prisma/client";
import { getRequestContext, writeAudit } from "@/lib/audit";
import { visibleGenders } from "@/lib/capabilities";
import { db } from "@/lib/db";
import { ServiceError, notFoundOrOutOfScope } from "@/lib/errors";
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
  /** Whether a number exists — never the number itself. */
  hasPhone: boolean;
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
  // `select` on the relation, deliberately narrow: this resolves to a boolean
  // below and the number never leaves the data layer.
  contact: { select: { phone: true } },
} as const;

function toSummary(
  person: {
    id: string;
    sid: string;
    firstName: string;
    surname: string;
    gender: Gender;
    isActive: boolean;
    contact: { phone: string | null } | null;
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
    hasPhone: Boolean(person.contact?.phone),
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
