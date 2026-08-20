import { cache } from "react";

import type { Gender } from "@/generated/prisma/client";
import { getRequestContext, writeAudit } from "@/lib/audit";
import { auth } from "@/lib/auth";
import type { Capability } from "@/lib/capabilities";
import { hasCapability, isSubjectInScope } from "@/lib/capabilities";
import { db } from "@/lib/db";
import { ServiceError, notFoundOrOutOfScope } from "@/lib/errors";
import type { Actor } from "@/lib/tx";

export type { Actor } from "@/lib/tx";

/**
 * THE SECURITY BOUNDARY (docs/12-access-control.md).
 *
 * Middleware checks authentication only. Layout gating is a UX affordance. This
 * module is the layer that actually decides, and it runs regardless of how an
 * operation was reached — so a route added later that forgets a check still
 * cannot bypass it.
 *
 * Every operation begins by loading the session user FROM THE DATABASE. Role,
 * scope and user id are never taken from the client, and never trusted from the
 * session object: a session is a claim, not a fact.
 *
 * Transaction mechanics (`auditedTransaction`, `lockItems`) live in
 * src/lib/tx.ts, which imports no authentication code.
 */

/**
 * The signed-in user, re-read from the database. Throws if absent or inactive.
 *
 * MEMOISED PER REQUEST with React's `cache`, and that is not a weakening of the
 * rule above it.
 *
 * The rule is that a session is a CLAIM and not a fact, so role and scope come
 * from the database rather than the cookie. That still holds: the read happens
 * once per request, freshly, and a user deactivated a moment ago is refused on
 * their very next request exactly as before. What is removed is re-asking the
 * same question four times inside one render, which no rule ever required.
 *
 * It was costing real money and real latency. Measured on the dev branch:
 * `/audit` issued 25 queries, of which 15 were repeated Session and User reads
 * — one pair for the page and one for each service it called. `cache` is
 * request-scoped and shares nothing between requests or users, so there is no
 * window in which one person's actor could be handed to another.
 */
export const requireUser = cache(async function requireUser(): Promise<Actor> {
  const session = await auth();
  const userId = session?.user?.id;

  if (!userId) {
    throw new ServiceError("FORBIDDEN", "You are not signed in.");
  }

  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      genderScope: true,
      isAuditor: true,
      isActive: true,
    },
  });

  if (!user || !user.isActive) {
    // Deactivated mid-session — refused on the very next request, which is the
    // whole reason sessions are database-backed rather than JWT.
    throw new ServiceError("FORBIDDEN", "Your access has been removed.");
  }

  const { isActive: _isActive, ...actor } = user;
  return actor;
});

/**
 * Assert a capability. Denials are audited — a pattern of them is either a bug
 * or someone probing.
 */
export async function requireCapability(capability: Capability): Promise<Actor> {
  const actor = await requireUser();

  if (!hasCapability(actor, capability)) {
    const { ip, userAgent } = await getRequestContext();
    await writeAudit(db, {
      action: "ACCESS_DENIED",
      outcome: "DENIED",
      actorUserId: actor.id,
      actorEmail: actor.email,
      summary: `Denied ${capability} for ${actor.role}/${actor.genderScope}`,
      data: { capability, role: actor.role, genderScope: actor.genderScope },
      ip,
      userAgent,
    });

    // Generic on purpose: never explain which capability was missing.
    throw new ServiceError("FORBIDDEN", "You do not have access to do that.");
  }

  return actor;
}

/**
 * Assert the subject person is within the caller's gender scope.
 *
 * Throws the SAME error as not-found, so a scoped volunteer cannot distinguish
 * "this SID does not exist" from "this SID belongs to the other list". The
 * subject's gender must come from the database, never from the request.
 */
export function requireSubjectInScope(actor: Actor, subjectGender: Gender): void {
  if (!isSubjectInScope(actor.genderScope, subjectGender)) {
    throw notFoundOrOutOfScope();
  }
}
