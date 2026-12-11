import type { AuditAction, AuditOutcome, Prisma } from "@/generated/prisma/client";
import type { PrismaClient } from "@/generated/prisma/client";

/**
 * Audit logging.
 *
 * The guarantee (docs/spec/13-audit-and-privacy.md): every mutation writes its audit
 * row in the SAME database transaction as the change. If the change commits, the
 * audit commits; if the audit write fails, the change rolls back. An un-audited
 * mutation must not be representable.
 *
 * That is why `writeAudit` takes a client as its first argument rather than
 * reaching for the global `db`: callers are forced to hand over their
 * transaction. See `auditedTransaction` in src/lib/service.ts, which makes the
 * audit payload a required argument so forgetting it is a type error.
 *
 * NEVER put a phone number, or any other personal detail beyond an SID, into
 * `summary` or `data`. A PHONE_REVEALED entry records THAT a number was read,
 * never the number itself.
 */

/** Accepts either the root client or a transaction client. */
export type DbClient = PrismaClient | Prisma.TransactionClient;

export interface AuditInput {
  action: AuditAction;
  /** One human-readable line. Shown directly in the audit table. */
  summary: string;
  outcome?: AuditOutcome;
  /** Null for scheduled jobs acting as the system. */
  actorUserId?: string | null;
  /** Snapshot, so the entry stays readable after the user is deleted. */
  actorEmail?: string | null;
  entityType?: string | undefined;
  entityId?: string | undefined;
  /** Snapshot of the SID this action concerned. */
  subjectPersonSid?: string | undefined;
  data?: Prisma.InputJsonValue | undefined;
  requestId?: string | undefined;
  ip?: string | undefined;
  userAgent?: string | undefined;
}

export async function writeAudit(client: DbClient, input: AuditInput): Promise<void> {
  await client.auditLog.create({
    data: {
      action: input.action,
      outcome: input.outcome ?? "SUCCESS",
      summary: input.summary,
      actorUserId: input.actorUserId ?? null,
      actorEmail: input.actorEmail ?? null,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      subjectPersonSid: input.subjectPersonSid ?? null,
      data: input.data ?? undefined,
      requestId: input.requestId ?? null,
      ip: input.ip ?? null,
      userAgent: input.userAgent ?? null,
    },
  });
}

export interface RequestContext {
  ip: string | undefined;
  userAgent: string | undefined;
}

/**
 * Client IP and user agent for audit entries.
 *
 * Behind Vercel's proxy the socket address is the proxy, so the client address
 * comes from x-forwarded-for. Only the first entry is taken: later entries are
 * attacker-controllable and would let someone forge their own audit trail.
 *
 * `next/headers` is imported dynamically so this module stays usable outside a
 * Next.js request — the seed script, migrations and tests all write audit rows,
 * and none of them has a request to read headers from.
 */
export async function getRequestContext(): Promise<RequestContext> {
  try {
    const { headers } = await import("next/headers");
    const headerList = await headers();
    const forwardedFor = headerList.get("x-forwarded-for");
    const ip =
      forwardedFor?.split(",")[0]?.trim() ||
      headerList.get("x-real-ip")?.trim() ||
      undefined;

    return {
      ip,
      userAgent: headerList.get("user-agent") ?? undefined,
    };
  } catch {
    // Outside a request scope (scheduled jobs, scripts) there are no headers.
    return { ip: undefined, userAgent: undefined };
  }
}
