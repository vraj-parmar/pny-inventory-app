import { redirect } from "next/navigation";

import { UserAdmin } from "@/components/user-admin";
import { hasCapability } from "@/lib/capabilities";
import { requireUser } from "@/lib/service";
import { accessOptions, listUsers } from "@/lib/services/users";

export const metadata = { title: "Access · PNY Inventory" };

/**
 * Who can sign in, and what they can reach (docs/spec/12-access-control.md).
 *
 * The capability check here is a UX affordance — it decides whether to render.
 * `listUsers` and every action re-check it server-side, because a route that
 * forgets this guard must still be safe.
 */
export default async function UsersPage() {
  const user = await requireUser();
  if (!hasCapability(user, "user.manage")) redirect("/");

  const [users, options] = await Promise.all([listUsers(), accessOptions()]);

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 md:px-6 md:py-8">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">
          Volunteers
        </h1>
        <p className="mt-1 text-sm text-ink-soft">
          Access has two parts: a <strong className="text-ink">role</strong>,
          which is what they can do, and a{" "}
          <strong className="text-ink">scope</strong>, which is whose records
          they can see. Both apply on every screen.
        </p>
      </header>

      <UserAdmin
        users={users}
        roles={options.roles}
        scopes={options.scopes}
        canGrantAuditor={options.canGrantAuditor}
        actorRole={user.role}
      />
    </div>
  );
}
