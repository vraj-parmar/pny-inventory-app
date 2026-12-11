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
 * THE SECURITY BOUNDARY (docs/spec/12-access-control.md).
 *
 * Middleware checks authentication only. Layout gating is a UX affordance. This
 * module is the layer that actually decides, and it runs regardless of how an
 * operation was reached — so a route added later that forgets a check still
 * cannot bypass it.
 *
 * Every operation begins by loading the session user FROM THE DATABASE. Role,
 * scope and user id are never taken from the client.
 *
 * Transaction mechanics (`auditedTransaction`, `lockItems`) live in
 * src/lib/tx.ts, which imports no authentication code.
 */

/**
 * The signed-in user, from the database. Throws if absent or inactive.
 *
 * MEMOISED PER REQUEST with React's `cache`. `/audit` once issued 25 queries, of
 * which 15 were repeated Session and User reads — one pair for the page and one
 * for each service it called. `cache` is request-scoped and shares nothing
 * between requests or users, so there is no window in which one person's actor
 * could be handed to another.
 *
 * ── WHY THIS READS THE SESSION AND NOT THE USER TABLE ──────────────────────
 *
 * THIS DEPENDS ENTIRELY ON `session: { strategy: "database" }`, and is a real
 * security hole without it. Read this before changing either.
 *
 * With database sessions, `auth()` makes the adapter run `getSessionAndUser`,
 * which is `session.findUnique({ include: { user: true } })` — a Session ⋈ User
 * join against the database, on THIS request. `auth.ts` then copies role,
 * scope, auditor and active onto the session object. So by the time this
 * function runs, the authoritative row has already been read, freshly, and
 * asking for it a second time returns bytes we are already holding.
 *
 * That second read was the highest-frequency query in the app: one wasted round
 * trip on every request and every server action, on a database billed by
 * compute-time.
 *
 * The rule this does NOT break is that role and scope come from the database
 * rather than from the client. They still do — the client cannot influence what
 * the adapter's join returns, and a user deactivated a moment ago is refused on
 * their very next request exactly as before, because their row is re-read every
 * time.
 *
 * The rule it WOULD break under `strategy: "jwt"`: a JWT is a signed claim
 * carried by the client and refreshed on its own schedule, so `session.user`
 * would be a snapshot of whatever was true when the token was minted —
 * deactivation would not take effect until it expired. `src/lib/auth.test.ts`
 * asserts the strategy for exactly this reason. Do not switch it without
 * putting the `db.user.findUnique` back.
 */
export const requireUser = cache(async function requireUser(): Promise<Actor> {
  const session = await auth();
  const user = session?.user;

  if (!user?.id) {
    throw new ServiceError("FORBIDDEN", "You are not signed in.");
  }

  if (!user.isActive) {
    // Deactivated mid-session — refused on the very next request, which is the
    // whole reason sessions are database-backed rather than JWT.
    throw new ServiceError("FORBIDDEN", "Your access has been removed.");
  }

  return {
    id: user.id,
    email: user.email ?? "",
    name: user.name ?? null,
    role: user.role,
    genderScope: user.genderScope,
    isAuditor: user.isAuditor,
  };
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
