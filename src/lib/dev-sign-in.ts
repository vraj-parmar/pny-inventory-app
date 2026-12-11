/**
 * Development-only sign-in: the switch and its constants.
 *
 * A pure module (no database, no Next.js imports) so the sign-in page, the
 * service and the tests can all ask the same question the same way.
 *
 * Two keys, both required:
 *
 *   - NODE_ENV must be "development". Next.js sets it, not the operator:
 *     `next dev` gives "development"; `next build` and `next start` give
 *     "production", and the build inlines that literal, so in a production
 *     bundle this function is constant `false`.
 *   - DEV_SIGN_IN must be exactly "true", an explicit opt-in in `.env`.
 */

type Env = Readonly<Record<string, string | undefined>>;

export function isDevSignInEnabled(env: Env = process.env): boolean {
  return env.NODE_ENV === "development" && env.DEV_SIGN_IN === "true";
}

/**
 * Only accounts on this domain can be signed in this way. RFC 2606 reserves
 * `.test`, so no real person can ever hold one of these addresses.
 */
export const DEV_EMAIL_DOMAIN = "@example.test";

/**
 * The cookie Auth.js reads over plain HTTP. Over HTTPS it would carry a
 * `__Secure-` prefix, but the dev sign-in only ever runs on `next dev`.
 */
export const DEV_SESSION_COOKIE = "authjs.session-token";

/** Auth.js's default session lifetime. */
export const DEV_SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
