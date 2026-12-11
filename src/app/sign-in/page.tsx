import { redirect } from "next/navigation";

import { Select } from "@/components/ui/input";
import { auth, signIn } from "@/lib/auth";
import { ROLE_LABELS, SCOPE_SHORT } from "@/lib/role-labels";
import { listDevUsers } from "@/lib/services/dev-sign-in";

import { devSignIn } from "./dev-actions";

/**
 * Landing page (FR-01).
 *
 * The first thing a volunteer sees. One action, no explanation needed.
 */

export const metadata = { title: "Sign in · PNY Inventory" };

/**
 * Auth.js error codes we can say something useful about. Anything else gets the
 * generic message — guessing at an unknown cause is worse than admitting it.
 */
const ERROR_MESSAGES: Record<string, { title: string; detail: string }> = {
  AccessDenied: {
    title: "This account is not on the list",
    detail:
      "Only volunteers who have been added by an admin can sign in. Ask an admin to add your Google address, then try again.",
  },
  Verification: {
    title: "That sign-in link has expired",
    detail: "Please try signing in again.",
  },
  Configuration: {
    title: "Sign-in is misconfigured",
    detail: "Please tell an admin — this needs fixing on the server.",
  },
};

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; callbackUrl?: string }>;
}) {
  const session = await auth();
  if (session?.user) redirect("/");

  const { error, callbackUrl } = await searchParams;
  // Empty unless `next dev` AND DEV_SIGN_IN=true (src/lib/dev-sign-in.ts).
  const devUsers = await listDevUsers();
  const problem = error
    ? (ERROR_MESSAGES[error] ?? {
        title: "Could not sign you in",
        detail: "Something went wrong. Please try again.",
      })
    : null;

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-6 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <div
            aria-hidden="true"
            className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand text-xl font-semibold text-white"
          >
            PNY
          </div>
          <h1 className="text-2xl font-semibold tracking-tight text-ink">
            PNY Inventory
          </h1>
          <p className="mt-2 text-sm text-ink-soft">
            Props and costumes · Paris Community Festival
          </p>
        </div>

        {problem && (
          <div
            role="alert"
            className="mb-6 rounded-card border border-danger/30 bg-danger-soft p-4"
          >
            <p className="text-sm font-semibold text-danger">{problem.title}</p>
            <p className="mt-1 text-sm text-ink-soft">{problem.detail}</p>
          </div>
        )}

        <form
          action={async () => {
            "use server";
            await signIn("google", { redirectTo: callbackUrl ?? "/" });
          }}
        >
          <button
            type="submit"
            className="flex min-h-14 w-full items-center justify-center gap-3 rounded-control border border-line bg-surface px-4 text-base font-medium text-ink transition-colors hover:bg-surface-sunken active:bg-surface-sunken"
          >
            <GoogleMark />
            Sign in with Google
          </button>
        </form>

        {devUsers.length > 0 && (
          <form
            action={devSignIn}
            aria-labelledby="dev-sign-in-heading"
            className="mt-6 rounded-card border border-dashed border-line p-4"
          >
            <h2 id="dev-sign-in-heading" className="text-sm font-semibold text-ink">
              Development sign-in
            </h2>
            <p className="mt-1 text-xs text-ink-soft">
              Local only. Signs in as a synthetic demo account.
            </p>
            <label htmlFor="dev-email" className="mt-3 block text-sm font-medium text-ink">
              Demo account
            </label>
            <Select id="dev-email" name="email" className="mt-1" required>
              {devUsers.map((u) => (
                <option key={u.email} value={u.email}>
                  {(u.name ?? u.email) +
                    " · " +
                    ROLE_LABELS[u.role] +
                    " · " +
                    SCOPE_SHORT[u.genderScope]}
                </option>
              ))}
            </Select>
            <button
              type="submit"
              className="mt-3 flex min-h-12 w-full items-center justify-center rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink transition-colors hover:bg-surface-sunken active:bg-surface-sunken"
            >
              Sign in as this account
            </button>
          </form>
        )}

        <p className="mt-6 text-center text-xs leading-relaxed text-ink-faint">
          Access is limited to volunteers added by an admin.
          <br />
          Activity in this app is recorded.
        </p>
      </div>
    </main>
  );
}

function GoogleMark() {
  return (
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 18 18">
      <path
        fill="#4285F4"
        d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62Z"
      />
      <path
        fill="#34A853"
        d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18Z"
      />
      <path
        fill="#FBBC05"
        d="M3.97 10.72a5.4 5.4 0 0 1 0-3.44V4.95H.96a9 9 0 0 0 0 8.1l3.01-2.33Z"
      />
      <path
        fill="#EA4335"
        d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.46.9 11.43 0 9 0A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58Z"
      />
    </svg>
  );
}
