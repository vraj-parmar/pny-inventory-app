import Link from "next/link";
import { notFound } from "next/navigation";

import { Card } from "@/components/ui/card";
import { visibleGenders } from "@/lib/capabilities";
import { fromDbDate } from "@/lib/dates";
import { db } from "@/lib/db";
import { requireCapability } from "@/lib/service";

/**
 * Everything allocated to one person, across every day.
 *
 * This exists because the three shapes an allocation can take — a box only, a
 * costume only, or both — are not three cases anybody thinks about separately.
 * They think "what has Vraj got for Parade Day?", and until now the only way to
 * answer it was to search two different lists and hope.
 *
 * Box-only and costume-only are NOT special cases here. Every day gets both
 * rows; an empty one shows what to do about it. That way "they have no costume"
 * is a visible fact rather than the absence of a row, which reads identically to
 * a screen that failed to load.
 *
 * This is a READ. Every edit is a link to the screen that owns it, so there is
 * exactly one place each kind of change is made.
 */

export const metadata = { title: "Allocations · PNY Inventory" };

export default async function PersonAllocationsPage({
  params,
}: {
  params: Promise<{ sid: string }>;
}) {
  const actor = await requireCapability("item.manage");
  const { sid } = await params;

  /**
   * Gender scope is applied in the QUERY. Somebody outside this actor's scope
   * must be indistinguishable from somebody who does not exist (invariant 17).
   */
  const person = await db.person.findFirst({
    where: {
      sid: decodeURIComponent(sid).trim(),
      gender: { in: visibleGenders(actor.genderScope) },
    },
    select: { id: true, sid: true, firstName: true, surname: true, gender: true, isTemporary: true },
  });
  if (!person) notFound();

  const [events, boxes, costumes] = await Promise.all([
    db.event.findMany({
      where: { isActive: true },
      orderBy: [{ date: "asc" }, { sortOrder: "asc" }],
      select: { id: true, name: true, date: true },
    }),
    db.box.findMany({
      where: { leadPersonId: person.id },
      select: {
        id: true,
        eventId: true,
        label: true,
        groupName: true,
        isPacked: true,
        collectedAt: true,
        items: { select: { plannedQty: true } },
      },
    }),
    db.costumeAllocation.findMany({
      where: { personId: person.id },
      select: {
        id: true,
        eventId: true,
        collectedAt: true,
        item: { select: { code: true, name: true } },
      },
    }),
  ]);

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 md:px-6 md:py-8">
      <Link
        href="/setup"
        className="mb-4 inline-flex min-h-11 items-center text-sm font-medium text-ink-soft hover:text-ink"
      >
        ← Setup
      </Link>

      <header className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">
          {person.firstName} {person.surname}
        </h1>
        <p className="tabular mt-1 text-sm text-ink-soft">
          SID {person.sid} · {person.gender === "GENTS" ? "Gents" : "Ladies"}
          {person.isTemporary ? " · temporary ID" : ""}
        </p>
        <Link
          href={`/person/${encodeURIComponent(person.sid)}`}
          className="mt-1 inline-flex min-h-11 items-center text-sm font-medium text-brand underline-offset-2 hover:underline"
        >
          Open at the desk →
        </Link>
      </header>

      <div className="space-y-5">
        {events.map((event) => {
          const eventBoxes = boxes.filter((b) => b.eventId === event.id);
          const costume = costumes.find((c) => c.eventId === event.id);

          return (
            <section key={event.id}>
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-faint">
                {event.name} · {fromDbDate(event.date)}
              </h2>

              <div className="space-y-2">
                {eventBoxes.length === 0 ? (
                  <Empty
                    what="No box"
                    detail="They are not a group lead for this day."
                    href="/setup/boxes"
                    action="Create one"
                  />
                ) : (
                  eventBoxes.map((box) => (
                    <Link key={box.id} href={`/setup/boxes/${box.id}`}>
                      <Card padding="sm" className="hover:bg-surface-sunken">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-base font-semibold text-ink">Box {box.label}</p>
                            <p className="tabular text-sm text-ink-soft">
                              {box.groupName ? `${box.groupName} · ` : ""}
                              {box.items.length} item{box.items.length === 1 ? "" : "s"} ·{" "}
                              {box.items.reduce((s, i) => s + i.plannedQty, 0)} unit
                              {box.items.reduce((s, i) => s + i.plannedQty, 0) === 1 ? "" : "s"}
                            </p>
                          </div>
                          <span className="shrink-0 text-sm font-semibold">
                            {box.collectedAt ? (
                              <span className="text-ink-faint">Collected</span>
                            ) : box.isPacked ? (
                              <span className="text-ok">Packed</span>
                            ) : (
                              <span className="text-warn">Not packed</span>
                            )}
                          </span>
                        </div>
                      </Card>
                    </Link>
                  ))
                )}

                {costume ? (
                  <Link href={`/setup/costumes?q=${encodeURIComponent(person.sid)}`}>
                    <Card padding="sm" className="hover:bg-surface-sunken">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-base font-semibold text-ink">{costume.item.name}</p>
                          <p className="tabular font-mono text-sm text-ink-soft">
                            {costume.item.code}
                          </p>
                        </div>
                        {costume.collectedAt && (
                          <span className="shrink-0 text-sm font-semibold text-ink-faint">
                            Collected
                          </span>
                        )}
                      </div>
                    </Card>
                  </Link>
                ) : (
                  <Empty
                    what="No costume"
                    detail="Nothing is set aside for them to wear."
                    href={`/setup/costumes?event=${event.id}`}
                    action="Allocate one"
                  />
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

/**
 * An absence, stated.
 *
 * Deliberately not "nothing here" — a blank space reads the same as a screen
 * that failed, and "no costume" is a fact somebody needs to act on.
 */
function Empty({
  what,
  detail,
  href,
  action,
}: {
  what: string;
  detail: string;
  href: string;
  action: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-card border border-dashed border-line p-4">
      <div className="min-w-0">
        <p className="text-base font-medium text-ink-soft">{what}</p>
        <p className="text-sm text-ink-faint">{detail}</p>
      </div>
      <Link
        href={href}
        className="flex min-h-11 shrink-0 items-center rounded-control border border-line px-3 text-sm font-medium text-ink"
      >
        {action}
      </Link>
    </div>
  );
}
