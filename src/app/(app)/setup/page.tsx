import {
  BoxAllocationPaste,
  CostumeAllocationPaste,
} from "@/components/setup/allocation-paste";
import { Card } from "@/components/ui/card";
import { db } from "@/lib/db";
import { fromDbDate } from "@/lib/dates";
import { requireCapability } from "@/lib/service";

/**
 * Getting the data in.
 *
 * Everything the desk needs before a single person turns up: which days exist,
 * what the catalogue holds, who gets which box, and who gets which costume.
 *
 * The allocations change constantly right up to the event, so both are PASTES
 * rather than forms. Somebody re-cutting a group of forty is one paste, not
 * forty edits, and pasting the same sheet twice changes nothing the second
 * time.
 */

export const metadata = { title: "Setup · PNY Inventory" };

export default async function SetupPage() {
  await requireCapability("item.manage");

  const [events, props, costumes, bags, boxes, allocations] = await Promise.all([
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
  ]);

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 md:px-6 md:py-8">
      <header className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Setup</h1>
        <p className="mt-1 text-sm text-ink-soft">
          Events, the catalogue, and who gets what.
        </p>
      </header>

      <section className="mb-6">
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-faint">
          Where things stand
        </h2>
        <Card padding="sm">
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            <Stat label="Props" value={props} />
            <Stat label="Costumes" value={costumes} />
            <Stat label="Bags" value={bags} />
            <Stat label="Boxes" value={boxes} />
            <Stat label="Costume allocations" value={allocations} />
            <Stat label="Events" value={events.filter((e) => e.isActive).length} />
          </dl>
        </Card>
      </section>

      <section className="mb-6">
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-faint">
          Events
        </h2>
        <ul className="space-y-2">
          {events.map((event) => (
            <li key={event.id}>
              <Card padding="sm" tone={event.isActive ? "plain" : "info"}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-base font-semibold text-ink">{event.name}</p>
                    <p className="tabular text-sm text-ink-soft">
                      {event.code} · back by {fromDbDate(event.date)}
                      {event.isActive ? "" : " · not active"}
                    </p>
                  </div>
                  <p className="shrink-0 text-right text-sm text-ink-soft">
                    <span className="tabular block font-semibold text-ink">
                      {event._count.boxes}
                    </span>
                    boxes
                  </p>
                </div>
              </Card>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-sm text-ink-faint">
          Events are reference data and come from a migration, so they exist the moment the app
          deploys and cannot be lost by a bad paste.
        </p>
      </section>

      <section className="mb-6">
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-ink-faint">
          Boxes of props, per group
        </h2>
        <BoxAllocationPaste />
      </section>

      <section>
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-ink-faint">
          Costumes, per person
        </h2>
        <CostumeAllocationPaste />
      </section>
    </div>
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
