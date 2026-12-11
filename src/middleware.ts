import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/**
 * Edge middleware — AUTHENTICATION ONLY.
 *
 * This is an optimisation, not a security boundary (docs/spec/12-access-control.md).
 * It answers one cheap question: "does this request carry a session cookie?" If
 * not, it redirects to sign-in instead of rendering a shell the user cannot use.
 *
 * It deliberately does NOT check roles, gender scope, or even whether the
 * session is valid:
 *
 *   - Role and scope live in the database, and reaching Postgres from the edge
 *     on every request costs more than it saves.
 *   - Sessions are database-backed, so validating one means a query. The Prisma
 *     adapter cannot run on the edge runtime at all.
 *
 * Real enforcement happens server-side in layouts and, authoritatively, in the
 * service layer. A forged cookie gets past this file and then fails at the
 * first thing that matters. Never move an authorisation decision here on the
 * assumption it is "already checked" — it is not.
 */

// Auth.js v5 cookie names. The __Secure- prefix is used over HTTPS.
const SESSION_COOKIES = [
  "authjs.session-token",
  "__Secure-authjs.session-token",
];

export function middleware(request: NextRequest) {
  const hasSessionCookie = SESSION_COOKIES.some((name) =>
    request.cookies.has(name),
  );

  if (hasSessionCookie) return NextResponse.next();

  const signInUrl = new URL("/sign-in", request.url);
  // Send them back where they were headed once they are signed in.
  const { pathname, search } = request.nextUrl;
  if (pathname !== "/") {
    signInUrl.searchParams.set("callbackUrl", `${pathname}${search}`);
  }

  return NextResponse.redirect(signInUrl);
}

export const config = {
  matcher: [
    /**
     * Everything except:
     *   api/auth      — the sign-in flow itself
     *   api/cron      — authenticated by CRON_SECRET, not a session
     *   api/health    — must answer while signed out
     *   sign-in       — would redirect to itself
     *   _next/*       — build output
     *   static assets
     */
    "/((?!api/auth|api/cron|api/health|sign-in|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)",
  ],
};
