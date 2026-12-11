import Link from "next/link";

import { Card, Notice } from "@/components/ui/card";
import { db } from "@/lib/db";
import { formatDay, fromDbDate } from "@/lib/dates";
import { requireCapability } from "@/lib/service";

/**
 * Setup, as a hub.
 *
 * This was one long page holding stats and both paste panels, and it grew past
 * the point where anybody could find anything on it. It is now four small
 * screens with this one in front, because the four jobs underneath are done by
 * different people at different times and only ever one at a time.
 *
 * The hub's own job is to answer "what is missing?" before anybody goes
 * looking. A day with no boxes is the single most expensive thing to discover
 * late — it means a group arrives at the desk to be told they have nothing — so
 * it is stated at the top rather than left to be inferred from a zero in a grid.
 */

export const metadata = { title: "Setup · PNY Inventory" };

export default async function SetupPage() {
  await requireCapability("item.manage");

  const [events, props, costumes, bags, boxes, allocations, unpacked, emptyBoxes, stock] =
    await Promise.all([
      db.event.findMany({
        orderBy: [{ date: "asc" }, { sortOrder: "asc" }],
        select: {
          id: true,
          code: true,
          name: true,
          date: true,
          isActive: true,
          _count: { select: { boxes: true, costumeAllocations: true } },
        },
      }),
      db.item.count({ where: { type: "PROP", isActive: true } }),
      db.item.count({ where: { type: "COSTUME", isActive: true } }),
      db.bag.count(),
      db.box.count(),
      db.costumeAllocation.count(),
      db.box.count({ where: { isPacked: false, collectedAt: null, event: { isActive: true } } }),
      db.box.count({ where: { items: { none: {} } , collectedAt: null } }),
      /**
       * Two sums straight off `Item`, no aggregate over the loan history —
       * `onLoanQty` is denormalised precisely so a summary like this costs one
       * row read rather than a join across every check-out line.
       */
      db.item.aggregate({
        where: { isActive: true },
        _sum: { totalQty: true, onLoanQty: true },
      }),
    ]);

  const totalUnits = stock._sum.totalQty ?? 0;
  const onLoanUnits = stock._sum.onLoanQty ?? 0;

  const activeEvents = events.filter((e) => e.isActive);
  const daysWithNothing = activeEvents.filter(
    (e) => e._count.boxes === 0 && e._count.costumeAllocations === 0,
  );

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 md:px-6 md:py-8">
      <header className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Setup</h1>
        <p className="mt-1 text-sm text-ink-soft">Who gets what, and what is in the catalogue.</p>
      </header>

      {/* What is missing, stated before anybody has to go looking for it. */}
      {(daysWithNothing.length > 0 || emptyBoxes > 0) && (
        <div className="mb-5 space-y-2">
          {daysWithNothing.map((event) => (
            <Notice key={event.id} tone="warn" role={undefined}>
              <span className="font-semibold">{event.name} has nothing allocated.</span> Nobody
              can collect anything for that day yet.
            </Notice>
          ))}
          {emptyBoxes > 0 && (
            <Notice tone="warn" role={undefined}>
              {emptyBoxes} box{emptyBoxes === 1 ? " has" : "es have"} no contents. An empty box
              hands over nothing and cannot be packed.
            </Notice>
          )}
        </div>
      )}

      {/* INVENTORY sits above ALLOCATIONS because it answers the earlier
          question: what exists, before who gets it. */}
      <section className="mb-6">
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-faint">
          Inventory
        </h2>
        <Tile
          href="/setup/inventory"
          title="Stock"
          detail={
            `${props + costumes} item${props + costumes === 1 ? "" : "s"} · ` +
            `${totalUnits.toLocaleString()} unit${totalUnits === 1 ? "" : "s"}` +
            (onLoanUnits > 0 ? ` · ${onLoanUnits.toLocaleString()} on loan` : "")
          }
        />
      </section>

      <section className="mb-6">
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-faint">
          Allocations
        </h2>
        <div className="space-y-2">
          <Tile
            href="/setup/boxes"
            title="Boxes"
            detail={
              boxes === 0
                ? "None yet — create one, or paste a sheet"
                : `${boxes} box${boxes === 1 ? "" : "es"}${unpacked > 0 ? ` · ${unpacked} not packed` : " · all packed"}`
            }
          />
          <Tile
            href="/setup/costumes"
            title="Costumes"
            detail={
              allocations === 0
                ? "Nobody has one yet"
                : `${allocations} allocation${allocations === 1 ? "" : "s"} · one per person, per day`
            }
          />
          <Tile
            href="/setup/import"
            title="Bulk paste"
            detail="A whole sheet at once. Replaces what it names"
          />
        </div>
      </section>

      {/* A SID goes straight to that person's whole picture — a box, a costume,
          both or neither — which is the question actually being asked. */}
      <section className="mb-6">
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-faint">
          Look somebody up
        </h2>
        <form action="/setup/person" className="flex gap-2">
          <input
            name="sid"
            inputMode="numeric"
            placeholder="SID"
            aria-label="Find a person by SID"
            className="tabular min-h-12 min-w-0 flex-1 rounded-control border border-line bg-surface px-3.5 text-base text-ink"
          />
          <button
            type="submit"
            className="min-h-12 rounded-control bg-ink px-4 text-sm font-medium text-white"
          >
            Find
          </button>
        </form>
        <p className="mt-1 text-sm text-ink-faint">
          Everything they have, across every day, in one place.
        </p>
      </section>

      <section className="mb-6">
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-faint">
          The catalogue
        </h2>
        <Card padding="sm">
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <Stat label="Props" value={props} />
            <Stat label="Costumes" value={costumes} />
            <Stat label="Bags" value={bags} />
            <Stat label="Days" value={activeEvents.length} />
          </dl>
        </Card>
      </section>

      <section>
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-faint">
          Days
        </h2>
        <ul className="space-y-2">
          {events.map((event) => (
            <li key={event.id}>
              <Card padding="sm" tone={event.isActive ? "plain" : "info"}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-base font-semibold text-ink">{event.name}</p>
                    <p className="tabular text-sm text-ink-soft">
                      {event.code} · back by {formatDay(fromDbDate(event.date))}
                      {event.isActive ? "" : " · not active"}
                    </p>
                  </div>
                  <p className="tabular shrink-0 text-right text-sm text-ink-soft">
                    <span className="block font-semibold text-ink">{event._count.boxes}</span>
                    boxes
                    <span className="mt-1 block font-semibold text-ink">
                      {event._count.costumeAllocations}
                    </span>
                    costumes
                  </p>
                </div>
              </Card>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-sm text-ink-faint">
          Days are reference data and come from a migration, so they exist the moment the app
          deploys and cannot be lost by a bad paste.
        </p>
      </section>
    </div>
  );
}

function Tile({ href, title, detail }: { href: string; title: string; detail: string }) {
  return (
    <Link
      href={href}
      className="flex min-h-16 items-center justify-between gap-3 rounded-card border border-line bg-surface p-4 hover:bg-surface-sunken"
    >
      <div className="min-w-0">
        <p className="text-base font-semibold text-ink">{title}</p>
        <p className="text-sm text-ink-soft">{detail}</p>
      </div>
      <span aria-hidden="true" className="shrink-0 text-lg text-ink-faint">
        →
      </span>
    </Link>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <dt className="text-xs text-ink-faint">{label}</dt>
      <dd className="tabular text-xl font-semibold text-ink">{value}</dd>
    </div>
  );
}
