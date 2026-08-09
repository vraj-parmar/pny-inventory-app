import { redirect } from "next/navigation";

import { auth, signOut } from "@/lib/auth";
import { db } from "@/lib/db";

/**
 * TEMPORARY home page — proves the auth and database chain works end to end.
 *
 * Replaced by the real role-scoped dashboard (docs/14-ui-and-navigation.md)
 * once the app shell lands.
 */

export default async function HomePage() {
  const session = await auth();
  if (!session?.user) redirect("/sign-in");

  // The session is a claim, not a fact. Authorisation always re-reads the user
  // from the database — docs/12-access-control.md.
  const user = await db.user.findUnique({
    where: { id: session.user.id },
    select: {
      email: true,
      name: true,
      role: true,
      genderScope: true,
      isAuditor: true,
      isActive: true,
    },
  });

  if (!user?.isActive) {
    // Deactivated mid-session: refused on the very next request.
    redirect("/sign-in?error=AccessDenied");
  }

  const [people, items, users, auditEntries] = await Promise.all([
    db.person.count(),
    db.item.count(),
    db.user.count(),
    db.auditLog.count(),
  ]);

  return (
    <main className="mx-auto max-w-2xl px-5 py-10">
      <header className="mb-8">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">
          PNY Inventory
        </h1>
        <p className="mt-1 text-sm text-ink-soft">
          Week 1 · foundation. The dashboard replaces this page.
        </p>
      </header>

      <section className="mb-6 rounded-[--radius-card] border border-line bg-surface p-5">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
          Signed in
        </h2>
        <p className="mt-2 text-lg font-medium text-ink">
          {user.name ?? user.email}
        </p>
        <p className="text-sm text-ink-soft">{user.email}</p>

        <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-line pt-4 text-sm">
          <div>
            <dt className="text-xs text-ink-faint">Role</dt>
            <dd className="mt-0.5 font-medium text-ink">{user.role}</dd>
          </div>
          <div>
            <dt className="text-xs text-ink-faint">Scope</dt>
            <dd className="mt-0.5 font-medium text-ink">{user.genderScope}</dd>
          </div>
          <div>
            <dt className="text-xs text-ink-faint">Auditor</dt>
            <dd className="mt-0.5 font-medium text-ink">
              {user.isAuditor ? "Yes" : "No"}
            </dd>
          </div>
        </dl>
      </section>

      <section className="mb-8 rounded-[--radius-card] border border-line bg-surface p-5">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
          Database
        </h2>
        <dl className="mt-3 grid grid-cols-4 gap-3 text-sm">
          <Stat label="People" value={people} />
          <Stat label="Items" value={items} />
          <Stat label="Users" value={users} />
          <Stat label="Audit" value={auditEntries} />
        </dl>
      </section>

      <form
        action={async () => {
          "use server";
          await signOut({ redirectTo: "/sign-in" });
        }}
      >
        <button
          type="submit"
          className="min-h-12 rounded-[--radius-control] border border-line bg-surface px-5 text-sm font-medium text-ink transition-colors hover:bg-surface-sunken"
        >
          Sign out
        </button>
      </form>
    </main>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <dt className="text-xs text-ink-faint">{label}</dt>
      <dd className="tabular mt-0.5 text-xl font-semibold text-ink">{value}</dd>
    </div>
  );
}
