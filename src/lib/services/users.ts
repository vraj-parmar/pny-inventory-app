import { z } from "zod";

import type { GenderScope, Role } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { ServiceError } from "@/lib/errors";
import { assignableRoles, assignableScopes } from "@/lib/capabilities";
import { requireCapability, requireUser } from "@/lib/service";
import type { Actor } from "@/lib/service";
import { auditedTransaction } from "@/lib/tx";

/**
 * Volunteer accounts and access tiers (docs/12-access-control.md).
 *
 * Every rule here exists to stop someone quietly widening their own reach:
 *
 *  - Nobody edits their own role, scope or auditor flag. Not even the owner.
 *  - An admin may only assign roles strictly BELOW their own, so admins cannot
 *    mint peers.
 *  - Only an OWNER may create, promote or demote an ADMIN or another OWNER.
 *  - Only an OWNER may grant or revoke audit access — not admins, and
 *    pointedly not other auditors.
 *  - A gender-scoped admin may only manage users within their own scope.
 */

export interface UserRow {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  genderScope: GenderScope;
  isAuditor: boolean;
  isActive: boolean;
  createdAt: Date;
  /** True for the signed-in user, so the UI can explain why edits are locked. */
  isSelf: boolean;
}


function assertCanAssign(actor: Actor, role: Role, scope: GenderScope): void {
  if (!assignableRoles(actor).includes(role)) {
    throw new ServiceError(
      "FORBIDDEN",
      role === "OWNER" || role === "ADMIN"
        ? "Only an owner can create or change an owner or admin."
        : "You cannot assign that role.",
    );
  }
  if (!assignableScopes(actor).includes(scope)) {
    throw new ServiceError(
      "FORBIDDEN",
      `Your own access is limited to ${actor.genderScope.toLowerCase()}, so you cannot grant wider access.`,
    );
  }
  // Transit requires BOTH, so a scoped LOGISTICS user could never do the job.
  if (role === "LOGISTICS" && scope !== "BOTH") {
    throw new ServiceError(
      "VALIDATION_FAILED",
      "Logistics covers transit and receiving, which are not gender-specific — it needs access to both.",
    );
  }
}

/** Refuses any edit a user makes to their own access. */
function assertNotSelf(actor: Actor, targetUserId: string): void {
  if (actor.id === targetUserId) {
    throw new ServiceError(
      "FORBIDDEN",
      "You cannot change your own role or access. Ask another owner.",
    );
  }
}

export async function listUsers(): Promise<UserRow[]> {
  const actor = await requireCapability("user.manage");

  const users = await db.user.findMany({
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      genderScope: true,
      isAuditor: true,
      isActive: true,
      createdAt: true,
    },
    orderBy: [{ isActive: "desc" }, { role: "asc" }, { email: "asc" }],
  });

  return users.map((user) => ({ ...user, isSelf: user.id === actor.id }));
}

/** Looks a person up by SID so the form can prefill their name. */
export async function findPersonForUser(
  sid: string,
): Promise<{ sid: string; name: string } | null> {
  await requireCapability("user.manage");

  const person = await db.person.findUnique({
    where: { sid: sid.trim() },
    select: { sid: true, firstName: true, surname: true },
  });
  if (!person) return null;
  return { sid: person.sid, name: `${person.firstName} ${person.surname}`.trim() };
}

export const createUserSchema = z.object({
  email: z.string().trim().toLowerCase().email("That is not a valid email address"),
  name: z.string().trim().max(120).optional(),
  role: z.enum(["OWNER", "ADMIN", "LOGISTICS", "EOD_CHECKER", "VOLUNTEER"]),
  genderScope: z.enum(["GENTS", "LADIES", "BOTH"]),
  /** Optional: their SID, purely so the name can be prefilled and audited. */
  sid: z.string().trim().max(20).optional(),
});

export async function createUser(input: z.infer<typeof createUserSchema>): Promise<void> {
  const actor = await requireCapability("user.manage");
  const data = createUserSchema.parse(input);
  assertCanAssign(actor, data.role, data.genderScope);

  await auditedTransaction(actor, async (tx) => {
    const existing = await tx.user.findUnique({
      where: { email: data.email },
      select: { id: true, isActive: true },
    });
    if (existing) {
      throw new ServiceError(
        "VALIDATION_FAILED",
        existing.isActive
          ? "That email already has access."
          : "That email already exists but is deactivated — reactivate it instead.",
      );
    }

    const user = await tx.user.create({
      data: {
        email: data.email,
        name: data.name || null,
        role: data.role,
        genderScope: data.genderScope,
        // Audit access is never granted at creation — it is a separate,
        // owner-only decision (FR-94).
        isAuditor: false,
        isActive: true,
        createdByUserId: actor.id,
      },
      select: { id: true, email: true },
    });

    return {
      result: undefined,
      audit: {
        action: "USER_CREATED",
        entityType: "User",
        entityId: user.id,
        ...(data.sid ? { subjectPersonSid: data.sid } : {}),
        summary: `Added ${data.name ?? user.email} as ${data.role} (${data.genderScope})`,
        data: { email: user.email, role: data.role, genderScope: data.genderScope },
      },
    };
  });
}

export const updateAccessSchema = z.object({
  userId: z.string().min(1),
  role: z.enum(["OWNER", "ADMIN", "LOGISTICS", "EOD_CHECKER", "VOLUNTEER"]),
  genderScope: z.enum(["GENTS", "LADIES", "BOTH"]),
});

export async function updateAccess(
  input: z.infer<typeof updateAccessSchema>,
): Promise<void> {
  const actor = await requireCapability("user.manage");
  const data = updateAccessSchema.parse(input);
  assertNotSelf(actor, data.userId);
  assertCanAssign(actor, data.role, data.genderScope);

  await auditedTransaction(actor, async (tx) => {
    const before = await tx.user.findUnique({
      where: { id: data.userId },
      select: { id: true, email: true, name: true, role: true, genderScope: true },
    });
    if (!before) throw new ServiceError("NOT_FOUND", "That volunteer no longer exists.");

    // Demoting or promoting an existing admin/owner is an owner-only act, even
    // if the NEW role would otherwise be assignable.
    if ((before.role === "OWNER" || before.role === "ADMIN") && actor.role !== "OWNER") {
      throw new ServiceError("FORBIDDEN", "Only an owner can change an owner or admin.");
    }

    await tx.user.update({
      where: { id: data.userId },
      data: { role: data.role, genderScope: data.genderScope },
    });

    const audit = [];
    if (before.role !== data.role) {
      audit.push({
        action: "USER_ROLE_CHANGED" as const,
        entityType: "User",
        entityId: before.id,
        summary: `${before.name ?? before.email}: ${before.role} → ${data.role}`,
        data: { from: before.role, to: data.role, email: before.email },
      });
    }
    if (before.genderScope !== data.genderScope) {
      audit.push({
        action: "USER_SCOPE_CHANGED" as const,
        entityType: "User",
        entityId: before.id,
        summary: `${before.name ?? before.email}: ${before.genderScope} → ${data.genderScope}`,
        data: { from: before.genderScope, to: data.genderScope, email: before.email },
      });
    }
    if (audit.length === 0) {
      audit.push({
        action: "USER_ROLE_CHANGED" as const,
        entityType: "User",
        entityId: before.id,
        summary: `${before.name ?? before.email}: access reviewed, nothing changed`,
      });
    }

    return { result: undefined, audit };
  });
}

/** Grant or revoke audit access. OWNER only, and never on yourself (FR-94). */
export async function setAuditor(userId: string, isAuditor: boolean): Promise<void> {
  const actor = await requireCapability("user.grantAuditor");
  assertNotSelf(actor, userId);

  await auditedTransaction(actor, async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, name: true, isAuditor: true },
    });
    if (!user) throw new ServiceError("NOT_FOUND", "That volunteer no longer exists.");

    await tx.user.update({ where: { id: userId }, data: { isAuditor } });

    return {
      result: undefined,
      audit: {
        action: isAuditor ? "AUDITOR_GRANTED" : "AUDITOR_REVOKED",
        entityType: "User",
        entityId: user.id,
        summary: `${isAuditor ? "Granted" : "Revoked"} audit access for ${user.name ?? user.email}`,
        data: { email: user.email },
      },
    };
  });
}

export async function setActive(userId: string, isActive: boolean): Promise<void> {
  const actor = await requireCapability("user.manage");
  assertNotSelf(actor, userId);

  await auditedTransaction(actor, async (tx) => {
    const user = await tx.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, name: true, role: true },
    });
    if (!user) throw new ServiceError("NOT_FOUND", "That volunteer no longer exists.");

    if ((user.role === "OWNER" || user.role === "ADMIN") && actor.role !== "OWNER") {
      throw new ServiceError("FORBIDDEN", "Only an owner can deactivate an owner or admin.");
    }

    if (!isActive) {
      // Sessions are database-backed, so removing them ends access on the very
      // next request rather than whenever a token happens to expire.
      await tx.session.deleteMany({ where: { userId } });
    }

    await tx.user.update({ where: { id: userId }, data: { isActive } });

    return {
      result: undefined,
      audit: {
        action: "USER_DEACTIVATED",
        entityType: "User",
        entityId: user.id,
        summary: `${isActive ? "Reactivated" : "Deactivated"} ${user.name ?? user.email}`,
        data: { email: user.email, isActive },
      },
    };
  });
}

/** What the signed-in user is permitted to hand out, for the form. */
export async function accessOptions(): Promise<{
  roles: Role[];
  scopes: GenderScope[];
  canGrantAuditor: boolean;
}> {
  const actor = await requireUser();
  return {
    roles: assignableRoles(actor),
    scopes: assignableScopes(actor),
    canGrantAuditor: actor.role === "OWNER",
  };
}
