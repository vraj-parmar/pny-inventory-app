import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * A tripwire on the session strategy, and it is deliberately textual.
 *
 * WHAT IT GUARDS. `requireUser` (src/lib/service.ts) builds the actor from
 * `session.user` instead of issuing its own `db.user.findUnique`. That removed
 * one round trip from every request and every server action — the
 * highest-frequency query in the app, on a database billed by compute-time.
 *
 * It is safe under `strategy: "database"` and ONLY under it. The adapter's
 * `getSessionAndUser` is a Session ⋈ User join run on the current request, so
 * role, scope and the active flag are database facts the client cannot
 * influence, and a deactivated volunteer is refused on their very next request.
 *
 * Under `strategy: "jwt"` the identical code would trust a signed claim carried
 * by the browser and refreshed on its own schedule: a deactivated volunteer
 * would keep working until the token expired, and a role change would not take
 * effect. That is a security hole, not a performance regression, and it would
 * not fail any other test.
 *
 * WHY TEXT AND NOT AN IMPORT. Importing `@/lib/auth` pulls in `next-auth`,
 * which imports `next/server` in a form Node's ESM resolver rejects outside
 * Next's own bundler. Inlining the whole package into the test runner to assert
 * one string is disproportionate. This reads the source instead — narrower than
 * a behavioural test, but it catches the exact edit that matters, and it costs
 * nothing.
 *
 * IF THIS FAILS: the fix is to restore the `db.user.findUnique` in
 * `requireUser`, not to change the expectation here.
 */

const source = readFileSync(join(process.cwd(), "src/lib/auth.ts"), "utf8");
const normalised = source.replace(/\s+/g, " ");

describe("session strategy", () => {
  it("is database-backed, which requireUser depends on", () => {
    expect(normalised).toContain('session: { strategy: "database" }');
    expect(normalised).not.toContain('strategy: "jwt"');
  });

  it("keeps the config named, so it stays assertable", () => {
    // Inlining it back into `NextAuth({ ... })` would not break the app, but it
    // would quietly remove the only handle anything has on it.
    expect(normalised).toContain("export const authConfig");
  });

  it("copies every field the actor is built from onto the session", () => {
    /**
     * `requireUser` reads id, email, name, role, genderScope, isAuditor and
     * isActive off `session.user`. Auth.js supplies the first three; the rest
     * are copied by the session callback below. A field dropped from there
     * arrives as `undefined` and silently widens or narrows someone's access —
     * `isActive` most dangerously of all, because `undefined` is falsy and
     * would lock everybody out rather than let anybody in.
     */
    for (const field of ["role", "genderScope", "isAuditor", "isActive"]) {
      expect(normalised, `session callback must set ${field}`).toContain(
        `session.user.${field} = user.${field}`,
      );
    }
    expect(normalised).toContain("session.user.id = user.id");
  });
});
