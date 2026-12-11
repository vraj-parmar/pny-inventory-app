/**
 * A session shaped exactly like the one Auth.js builds.
 *
 * The integration tests mock `@/lib/auth` because there is no browser and no
 * Google. What the mock must NOT do is hand back a thinner session than
 * production, because `requireUser` now builds the actor from `session.user`.
 *
 * So this does what the adapter does: `getSessionAndUser` is a Session ⋈ User
 * join, and the session callback copies role, scope, auditor and active across.
 * Reading the row here rather than hard-coding it is what keeps
 * `db.user.update({ role })` working mid-test — the next call picks the change
 * up, exactly as a real request would.
 */
export async function sessionForUser(userId: string) {
  const { db } = await import("@/lib/db");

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

  if (!user) return null;

  return {
    user,
    expires: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  };
}
