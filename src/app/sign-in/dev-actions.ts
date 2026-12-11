"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { DEV_SESSION_COOKIE } from "@/lib/dev-sign-in";
import { createDevSession } from "@/lib/services/dev-sign-in";

/**
 * Development-only sign-in, as a server action.
 *
 * Thin by design: the service decides whether this is allowed and writes the
 * session and its audit row; this only sets the cookie Auth.js will read on the
 * next request. A refusal goes back to the sign-in page with the same generic
 * error a refused Google sign-in shows.
 */
export async function devSignIn(formData: FormData): Promise<void> {
  const result = await createDevSession({ email: formData.get("email") });
  if (!result.ok) redirect("/sign-in?error=AccessDenied");

  const jar = await cookies();
  jar.set(DEV_SESSION_COOKIE, result.data.sessionToken, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: false,
    expires: result.data.expires,
  });

  redirect("/");
}
