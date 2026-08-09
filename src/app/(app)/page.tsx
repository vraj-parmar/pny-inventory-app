import { StatGrid, StatTile } from "@/components/stat-tile";
import { hasCapability } from "@/lib/capabilities";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/service";

/**
 * Dashboard (FR-100 to FR-102).
 *
 * Tiles are scoped by role and gender scope, and every one links through to the
 * filtered detail behind it.
 *
 * Loan-based tiles (out now, overdue, awaiting EoD) arrive with the quantity
 * engine in week 2. They are deliberately absent rather than hardcoded to zero:
 * a tile that always reads 0 teaches volunteers to ignore it.
 */

export const metadata = { title: "Dashboard · PNY Inventory" };

export default async function DashboardPage() {
  const user = await requireUser();

  const [items, unlocatedItems, people, users, auditEntries] = await Promise.all([
    db.item.count({ where: { isActive: true } }),
    // Stock that exists but cannot be found — it would appear on a pick-list
    // saying "location not set" and send a volunteer wandering.
    db.item.count({
      where: { isActive: true, OR: [{ rack: null }, { rowLetter: null }, { box: null }] },
    }),
    db.person.count({ where: { isActive: true } }),
    hasCapability(user, "user.manage")
      ? db.user.count({ where: { isActive: true } })
      : Promise.resolve(null),
    hasCapability(user, "audit.view") ? db.auditLog.count() : Promise.resolve(null),
  ]);

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 md:px-6 md:py-8">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">
          Dashboard
        </h1>
        <p className="mt-1 text-sm text-ink-soft">
          Paris Community Festival · props and costumes
        </p>
      </header>

      <StatGrid>
        <StatTile
          label="Items in catalogue"
          value={items}
          href="/inventory"
        />
        <StatTile
          label="No location set"
          value={unlocatedItems}
          hint={unlocatedItems > 0 ? "Cannot be found in the tent" : "All located"}
          tone={unlocatedItems > 0 ? "warn" : "ok"}
          href="/inventory?located=missing"
        />
        <StatTile label="People in directory" value={people} href="/admin/people" />
        {users !== null && (
          <StatTile label="Volunteers with access" value={users} href="/admin/users" />
        )}
        {auditEntries !== null && (
          <StatTile label="Audit entries" value={auditEntries} href="/audit" />
        )}
      </StatGrid>

      <section className="mt-8 rounded-[--radius-card] border border-line bg-surface p-5">
        <h2 className="text-sm font-semibold text-ink">Build progress</h2>
        <p className="mt-1 text-sm text-ink-soft">
          Week 1 lays the foundation. Check-out and check-in — and the loan
          figures that go with them — land in week 2.
        </p>
        <ul className="mt-4 space-y-2 text-sm">
          <Progress done>Sign-in, roles and gender scoping</Progress>
          <Progress done>Database, audit log, row locking</Progress>
          <Progress done>Navigation shell</Progress>
          <Progress>Inventory and people admin</Progress>
          <Progress>Directory and catalogue import</Progress>
          <Progress>Paris receiving</Progress>
        </ul>
      </section>
    </div>
  );
}

function Progress({
  children,
  done = false,
}: {
  children: React.ReactNode;
  done?: boolean;
}) {
  return (
    <li className="flex items-center gap-2.5">
      <span
        aria-hidden="true"
        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[0.625rem] ${
          done
            ? "border-ok bg-ok text-white"
            : "border-line-strong bg-surface text-transparent"
        }`}
      >
        ✓
      </span>
      <span className={done ? "text-ink-soft" : "text-ink-faint"}>{children}</span>
      <span className="sr-only">{done ? "(done)" : "(not started)"}</span>
    </li>
  );
}
