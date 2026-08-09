import type { GenderScope, Prisma, Role } from "@/generated/prisma/client";
import type { AuditInput } from "@/lib/audit";
import { getRequestContext, writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";

/**
 * Transaction mechanics: audited transactions and row locking.
 *
 * Deliberately free of any authentication import. Transaction correctness has
 * nothing to do with who is signed in, and keeping the two apart means this
 * module can be used from scripts, migrations and tests — none of which have a
 * session. Authorisation guards live in src/lib/service.ts and build on top.
 */

/** The signed-in user, as re-read from the database by the service layer. */
export interface Actor {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  genderScope: GenderScope;
  isAuditor: boolean;
}

/** What an audited unit of work must return: the result, and how to record it. */
export interface AuditedWork<T> {
  result: T;
  /** REQUIRED. One entry, or several when an operation is genuinely several events. */
  audit: AuditInput | AuditInput[];
}

/**
 * Run work in a transaction that CANNOT commit without an audit entry.
 *
 * This is the mechanism behind NFR-07: "an un-audited mutation must not be
 * representable". The callback's return type makes `audit` a required field, so
 * forgetting to record a mutation is a type error rather than something a code
 * review has to catch. The audit row is written inside the same transaction, so
 * if the change commits the audit commits, and if the audit write fails the
 * change rolls back.
 *
 * Actor and request context are filled in automatically — callers never have to
 * remember to attach them.
 */
export async function auditedTransaction<T>(
  actor: Actor | null,
  work: (tx: Prisma.TransactionClient) => Promise<AuditedWork<T>>,
  options?: { timeoutMs?: number },
): Promise<T> {
  const { ip, userAgent } = await getRequestContext();

  return db.$transaction(
    async (tx) => {
      const { result, audit } = await work(tx);
      const entries = Array.isArray(audit) ? audit : [audit];

      for (const entry of entries) {
        await writeAudit(tx, {
          ...entry,
          actorUserId: entry.actorUserId ?? actor?.id ?? null,
          actorEmail: entry.actorEmail ?? actor?.email ?? null,
          ip: entry.ip ?? ip,
          userAgent: entry.userAgent ?? userAgent,
        });
      }

      return result;
    },
    {
      // A desk volunteer should get a clear failure rather than a hung phone.
      timeout: options?.timeoutMs ?? 15_000,
      maxWait: 5_000,
    },
  );
}

/**
 * Lock item rows before touching availability (NFR-05).
 *
 * ALWAYS ordered by id. Two transactions grabbing the same pair of items in
 * opposite orders is a deadlock; a single consistent order everywhere makes
 * that impossible, which is why this helper exists rather than ad-hoc locking
 * at each call site.
 */
export async function lockItems(
  tx: Prisma.TransactionClient,
  itemIds: readonly string[],
): Promise<void> {
  const ordered = [...new Set(itemIds)].sort();
  if (ordered.length === 0) return;

  await tx.$queryRaw`
    SELECT id FROM "Item"
    WHERE id = ANY(${ordered}::text[])
    ORDER BY id
    FOR UPDATE
  `;
}
