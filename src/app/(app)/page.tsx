import { StatGrid, StatTile } from "@/components/stat-tile";
import { hasCapability } from "@/lib/capabilities";
import { RunBackup } from "@/components/run-backup";
import { getLastBackup } from "@/lib/services/backup";
import { countCriticalMismatches } from "@/lib/services/reconciliation";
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

  /**
   * ONE wave of queries, not three.
   *
   * Every tile here is independent, so the page is only as slow as its slowest
   * query — unless they are awaited in sequence, in which case it is as slow as
   * their sum. The backup and reconciliation reads used to sit below this block
   * on their own `await`s, which cost two extra round trips to Neon for no
   * ordering anybody needed.
   *
   * The capability checks stay inside the array: `hasCapability` is pure and
   * synchronous, so a tile the user cannot see still costs nothing.
   */
  const [items, unlocatedItems, people, users, auditEntries, backup, criticalMismatches] =
    await Promise.all([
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
      // A backup nobody can see the freshness of is a backup nobody trusts.
      hasCapability(user, "backup.runNow") ? getLastBackup() : Promise.resolve(null),
      /**
       * Negative availability means stock has been lent that does not exist. It
       * is the one reconciliation result an operator can act on immediately, so
       * it surfaces here rather than waiting for somebody to remember to run
       * the job.
       */
      hasCapability(user, "reconciliation.run")
        ? countCriticalMismatches()
        : Promise.resolve(null),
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
        {criticalMismatches !== null && criticalMismatches > 0 && (
          <StatTile
            label="Items over-lent"
            value={criticalMismatches}
            hint="Negative availability — run reconciliation"
            tone="danger"
            href="/admin/reconciliation"
          />
        )}
      </StatGrid>

      {hasCapability(user, "backup.runNow") && <BackupStatus backup={backup} />}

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

/**
 * How long ago, in words.
 *
 * At a two-hour cadence a healthy backup is routinely over an hour old, so a
 * raw minute count runs into the hundreds — a number nobody reads at a glance,
 * which is the whole point of putting freshness on the dashboard.
 */
function ageLabel(minutes: number): string {
  if (minutes < 1) return "just now";
  if (minutes < 90) return `${minutes} minute(s) ago`;

  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} hour(s) ago` : `${hours}h ${rest}m ago`;
}

/**
 * Freshness of the Sheet mirror, and the button that refreshes it.
 *
 * NOTHING REFRESHES THIS ON A SCHEDULE ANY MORE. The cadence was traded away to
 * stop the mirror waking the database around the clock, which means the copy is
 * exactly as fresh as the last time somebody pressed the button — so the age is
 * stated plainly rather than dressed up as a health status.
 *
 * "Never run" is called out as loudly as a failure: the two look identical from
 * the desk, and both mean there is nothing to fall back to.
 */
function BackupStatus({
  backup,
}: {
  backup: Awaited<ReturnType<typeof getLastBackup>>;
}) {
  if (!backup) {
    return (
      <section className="mt-6 rounded-[--radius-card] border border-warn/30 bg-warn-soft p-4">
        <h2 className="text-sm font-semibold text-warn">Backup has never run</h2>
        <p className="mt-1 text-sm text-ink-soft">
          There is nothing to fall back to if the app is unavailable. Take one
          now, and again before the tent opens.
        </p>
        <RunBackup ageMinutes={null} />
      </section>
    );
  }

  const failing = backup.consecutiveFailures > 0;
  const ageMinutes = Math.floor((Date.now() - backup.at.getTime()) / 60_000);

  /**
   * Half a day, not a missed-cron window.
   *
   * With no schedule there is no cadence to be behind, so this is a judgement
   * about how much work could be lost — not evidence that anything is broken.
   */
  const old = ageMinutes > 720;

  return (
    <section
      className={`mt-6 rounded-[--radius-card] border p-4 ${
        failing
          ? "border-danger/30 bg-danger-soft"
          : old
            ? "border-warn/30 bg-warn-soft"
            : "border-line bg-surface"
      }`}
    >
      <h2
        className={`text-sm font-semibold ${
          failing ? "text-danger" : old ? "text-warn" : "text-ink"
        }`}
      >
        {failing
          ? `Last backup FAILED — ${backup.consecutiveFailures} attempt(s) in a row`
          : `Backup Sheet last refreshed ${ageLabel(ageMinutes)}`}
      </h2>
      <p className="mt-1 text-sm text-ink-soft">
        {failing
          ? backup.summary
          : "Refreshed only when somebody presses the button — there is no longer a schedule."}
      </p>

      <RunBackup ageMinutes={ageMinutes} />
    </section>
  );
}
