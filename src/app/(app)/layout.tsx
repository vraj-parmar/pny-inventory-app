import { redirect } from "next/navigation";

import { BottomNav } from "@/components/bottom-nav";
import { OfflineBanner } from "@/components/offline-banner";
import { Sidebar } from "@/components/sidebar";
import { signOut } from "@/lib/auth";
import { ServiceError } from "@/lib/errors";
import { splitForBottomNav, visibleNavItems } from "@/lib/nav";
import { requireUser } from "@/lib/service";

/**
 * Authenticated shell.
 *
 * Middleware only checked that a session cookie exists. This layout is the
 * first place the session is actually validated against the database, and
 * `requireUser` is what catches a user deactivated mid-session.
 *
 * Navigation is derived from the user's capabilities, so a role sees only what
 * it can reach — absent entries, never disabled ones. This is presentation:
 * every destination re-checks server-side.
 */
export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  let user;
  try {
    user = await requireUser();
  } catch (error) {
    if (error instanceof ServiceError) redirect("/sign-in");
    throw error;
  }

  const items = visibleNavItems(user);
  const { bar, overflow } = splitForBottomNav(items);

  return (
    <div className="flex min-h-dvh">
      <Sidebar items={items} />

      <div className="flex min-w-0 flex-1 flex-col">
        <OfflineBanner />

        <header className="sticky top-0 z-30 flex min-h-14 items-center justify-between gap-3 border-b border-line bg-surface/95 px-4 backdrop-blur md:px-6">
          <span className="flex items-center gap-2 md:hidden">
            <span
              aria-hidden="true"
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand text-[0.625rem] font-bold text-white"
            >
              PNY
            </span>
          </span>

          <div className="ml-auto flex items-center gap-3">
            <div className="text-right">
              <p className="text-sm font-medium leading-tight text-ink">
                {user.name ?? user.email}
              </p>
              <p className="text-xs leading-tight text-ink-faint">
                {user.role === "VOLUNTEER" ? "Volunteer" : titleCase(user.role)}
                {user.genderScope !== "BOTH" && ` · ${titleCase(user.genderScope)}`}
              </p>
            </div>
            <form
              action={async () => {
                "use server";
                await signOut({ redirectTo: "/sign-in" });
              }}
            >
              <button
                type="submit"
                className="flex min-h-11 items-center rounded-[--radius-control] border border-line px-3 text-sm font-medium text-ink-soft transition-colors hover:bg-surface-sunken hover:text-ink"
              >
                Sign out
              </button>
            </form>
          </div>
        </header>

        {/*
          Bottom padding clears the FIXED mobile nav (min-h-16 plus the home
          indicator). Too little and the last action on a page sits underneath
          it, which reads as a missing button rather than a hidden one.
        */}
        <main className="flex-1 pb-[calc(7rem+env(safe-area-inset-bottom))] md:pb-8">
          {children}
        </main>
      </div>

      <BottomNav bar={bar} overflow={overflow} />
    </div>
  );
}

function titleCase(value: string): string {
  return value
    .toLowerCase()
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}
