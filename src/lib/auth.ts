import { PrismaAdapter } from "@auth/prisma-adapter";
import NextAuth, { type NextAuthConfig } from "next-auth";
import type { Adapter } from "next-auth/adapters";
import Google from "next-auth/providers/google";

import { getRequestContext, writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";

/**
 * Authentication (docs/spec/12-access-control.md).
 *
 * Google sign-in, restricted to an allowlist held in the database. There is no
 * self-registration and no "request access" flow: an unknown email is refused.
 *
 * Sessions are DATABASE-backed, not JWT, so deactivating a user takes effect on
 * their very next request rather than whenever a token happens to expire.
 * During an event where a phone might be lost or handed on, that matters.
 */

const prismaAdapter = PrismaAdapter(db);

/**
 * The allowlist backstop.
 *
 * The adapter's default behaviour is to CREATE a user on first sign-in — the
 * exact opposite of an allowlist. The `signIn` callback below also refuses
 * unknown emails and gives a clean error page, but this override is what makes
 * account creation structurally impossible: it does not depend on callback
 * ordering inside Auth.js, which could change between versions.
 *
 * Users are created only by the seed script or by an admin through
 * `user.create`.
 */
const adapter: Adapter = {
  ...prismaAdapter,
  createUser: () => {
    throw new Error(
      "Sign-up is disabled. Users must be added to the allowlist by an admin.",
    );
  },
};

/**
 * Named rather than inlined into `NextAuth(...)` so it can be asserted on.
 *
 * `src/lib/auth.test.ts` checks that the strategy is still `"database"`, because
 * `requireUser` builds the actor from `session.user` and that is only safe while
 * the adapter is re-reading the User row on every request. See the long note in
 * `src/lib/service.ts`.
 */
export const authConfig = {
  adapter,
  session: { strategy: "database" },
  trustHost: true,

  pages: {
    signIn: "/sign-in",
    error: "/sign-in",
  },

  providers: [
    Google({
      /**
       * Required, and safe here.
       *
       * Users are pre-created by an admin with an email but no linked Account
       * row. Without this flag Auth.js refuses to attach the Google identity to
       * that existing record and fails with OAuthAccountNotLinked, so nobody
       * could ever complete a first sign-in.
       *
       * The usual danger of this flag is an unverified email letting an attacker
       * claim someone else's account. Neither half applies: Google verifies the
       * addresses it asserts, and an address must already be on the allowlist to
       * get this far.
       */
      allowDangerousEmailAccountLinking: true,
    }),
  ],

  callbacks: {
    /** The allowlist gate. Refuses anyone without an active User row. */
    async signIn({ user }) {
      const email = user.email?.toLowerCase().trim();
      if (!email) return false;

      const existing = await db.user.findUnique({
        where: { email },
        select: { id: true, isActive: true },
      });

      if (!existing || !existing.isActive) {
        const { ip, userAgent } = await getRequestContext();
        await writeAudit(db, {
          action: "AUTH_SIGN_IN_DENIED",
          outcome: "DENIED",
          actorEmail: email,
          summary: existing
            ? `Sign-in denied: ${email} is deactivated`
            : `Sign-in denied: ${email} is not on the allowlist`,
          ip,
          userAgent,
        });
        return false;
      }

      return true;
    },

    /**
     * Attach role, scope and auditor flag to the session.
     *
     * Convenience for rendering only. The service layer always re-reads the user
     * from the database and never trusts these values for an authorisation
     * decision (docs/spec/12-access-control.md).
     */
    session({ session, user }) {
      if (session.user) {
        session.user.id = user.id;
        session.user.role = user.role;
        session.user.genderScope = user.genderScope;
        session.user.isAuditor = user.isAuditor;
        session.user.isActive = user.isActive;
      }
      return session;
    },
  },

  events: {
    async signIn({ user }) {
      const { ip, userAgent } = await getRequestContext();
      await writeAudit(db, {
        action: "AUTH_SIGN_IN",
        actorUserId: user.id ?? null,
        actorEmail: user.email ?? null,
        summary: `Signed in: ${user.email ?? "unknown"}`,
        ip,
        userAgent,
      });
    },

    async signOut(message) {
      const userId =
        "session" in message ? (message.session?.userId ?? null) : null;
      if (!userId) return;

      const user = await db.user.findUnique({
        where: { id: userId },
        select: { email: true },
      });

      const { ip, userAgent } = await getRequestContext();
      await writeAudit(db, {
        action: "AUTH_SIGN_OUT",
        actorUserId: userId,
        actorEmail: user?.email ?? null,
        summary: `Signed out: ${user?.email ?? userId}`,
        ip,
        userAgent,
      });
    },
  },
} satisfies NextAuthConfig;

export const { handlers, auth, signIn, signOut } = NextAuth(authConfig);
