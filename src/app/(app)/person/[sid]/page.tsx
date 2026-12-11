import Link from "next/link";
import { notFound } from "next/navigation";

import {
  PhoneGate,
  PhoneGateActions,
  PhoneGateCheck,
} from "@/components/desk/person-actions";
import { Card } from "@/components/ui/card";
import { getPersonDesk } from "@/lib/services/desk";
import { formatDay } from "@/lib/dates";

/**
 * The person hub.
 *
 * Both flows start here, and which one is offered is worked out rather than
 * asked. A volunteer with a queue should not have to classify somebody as a
 * collector or a returner before the app will help — plenty are both, and the
 * app already knows which.
 *
 * TO COLLECT comes first because it is the commoner errand and the one with a
 * deadline attached. STILL HOLDING sits under it, overdue first.
 */

export const metadata = { title: "Person · PNY Inventory" };

export default async function PersonPage({
  params,
}: {
  params: Promise<{ sid: string }>;
}) {
  const { sid } = await params;
  const desk = await getPersonDesk(decodeURIComponent(sid));

  // Out of scope and not found are the same answer, deliberately: anything else
  // leaks which list somebody is on.
  if (!desk) notFound();

  const { person, due, held, awaitingEod, alreadyCollected } = desk;
  const dueCount = due.reduce(
    (n, e) => n + e.boxes.length + e.costumes.length,
    0,
  );
  const heldUnits = held.reduce(
    (n, g) => n + g.lines.reduce((m, l) => m + l.stillOwed, 0),
    0,
  );

  return (
    <PhoneGate>
      <div className="mx-auto max-w-2xl px-4 py-6 md:px-6 md:py-8">
        <Link href="/" className="inline-flex min-h-11 items-center text-sm font-medium text-brand">
          ← Someone else
        </Link>

        <header className="mb-5 mt-3">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">
            {person.firstName} {person.surname}
          </h1>
          <p className="tabular mt-1 text-sm text-ink-soft">
            SID {person.sid} · {person.gender === "GENTS" ? "Gents" : "Ladies"}
            {person.country ? ` · ${person.country}` : ""}
          </p>
        </header>

        {/* Directly under the name, because the volunteer reads it back while
          the person is still standing there saying hello. */}
        <PhoneGateCheck
          sid={person.sid}
          firstName={person.firstName}
          phone={person.phone}
        />

        {/*
        THE NUMBER, LOUDLY, FOR AS LONG AS THEY EXIST.

        A temporary person cannot look their own SID up. It was invented for
        them minutes ago, it is on nothing they carry, and the desk cannot find
        them by name — so if they walk away without it they cannot bring their
        items back. Stating it once on a card at the moment of issuing is the
        worst possible time: that is when a volunteer has a queue and is least
        able to stop and write anything down. So it is stated every time this
        page is opened, which is also where somebody looks when they return.
      */}
        {person.isTemporary && (
          <div className="mb-6 rounded-card border-2 border-brand bg-brand-soft p-4 text-center">
            <p className="text-xs font-semibold uppercase tracking-wide text-brand">
              Temporary ID — read this out to them
            </p>
            <p className="tabular my-2 select-all font-mono text-5xl font-bold tracking-tight text-ink">
              {person.sid}
            </p>
            <p className="text-sm text-ink">
              They need this number to bring anything back. They are not in the
              directory, so nobody can look them up without it.
            </p>
          </div>
        )}

        <section className="mb-6">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-faint">
            To collect
          </h2>

          {dueCount === 0 ? (
            <Card tone={alreadyCollected ? "ok" : "info"}>
              <p className="text-sm font-medium text-ink">
                {alreadyCollected
                  ? `${person.firstName} has already collected everything.`
                  : `Nothing is allocated to ${person.firstName}.`}
              </p>
              <p className="mt-1 text-sm text-ink-soft">
                That is not a problem — you can still hand over anything they
                have come for.
              </p>
            </Card>
          ) : (
            <div className="space-y-3">
              {due.map((event) => (
                <Card key={event.eventId} padding="sm">
                  <p className="text-base font-semibold text-ink">
                    {event.eventName}
                  </p>
                  <p className="mt-0.5 text-sm text-ink-soft">
                    Back by {formatDay(event.date)}
                  </p>

                  <ul className="mt-3 space-y-2">
                    {event.boxes.map((box) => (
                      <li key={box.boxId}>
                        <p className="text-base font-semibold text-ink">
                          Box {box.label}
                        </p>
                        <p className="text-sm text-ink-soft">
                          {box.groupName ? `${box.groupName} · ` : ""}
                          {box.lines.length} prop
                          {box.lines.length === 1 ? "" : "s"}
                          {box.isPacked ? "" : " · not packed yet"}
                        </p>
                      </li>
                    ))}
                    {/* Led by the ITEM, not the place. Leading with the place
                      meant a costume in no bag announced itself as "Not in a box
                      or bag" where its name should have been. */}
                    {event.costumes.map((costume) => (
                      <li key={costume.allocationId}>
                        <p className="text-base font-semibold text-ink">
                          {costume.name}
                        </p>
                        <p className="text-sm text-ink-soft">
                          <span className="tabular font-mono">
                            {costume.code}
                          </span>
                          {costume.bags.length > 0
                            ? ` · ${costume.bags.map((b) => `Bag ${b}`).join(" or ")}`
                            : " · not in a bag yet"}
                        </p>
                      </li>
                    ))}
                  </ul>
                </Card>
              ))}
            </div>
          )}
        </section>

        <section>
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-faint">
            Still holding
          </h2>

          {held.length === 0 ? (
            /**
             * Nothing owed. If units are sitting in the end-of-day queue the
             * figure is stated, because a box that vanished with no explanation
             * reads as data loss — but it is a sentence, not a row with a button,
             * since there is nothing for this desk to do about it.
             */
            <Card tone={awaitingEod > 0 ? "info" : "plain"} padding="sm">
              <p className="text-sm font-medium text-ink">
                Nothing out. They owe nothing.
              </p>
              {awaitingEod > 0 && (
                <p className="mt-1 text-sm text-ink-soft">
                  {awaitingEod} unit{awaitingEod === 1 ? "" : "s"} handed back
                  and waiting on the end-of-day check. Already off their name.
                </p>
              )}
            </Card>
          ) : (
            <div className="space-y-3">
              {held.map((group) => (
                <Card key={group.boxId ?? "loose"} padding="sm">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-base font-semibold text-ink">
                        {group.boxId
                          ? `Box ${group.boxLabel}`
                          : "Costumes and extras"}
                      </p>
                      <p className="mt-0.5 text-sm text-ink-soft">
                        {group.lines.length} item
                        {group.lines.length === 1 ? "" : "s"}
                        {group.dueDate ? ` · due ${formatDay(group.dueDate)}` : ""}
                      </p>
                    </div>
                    <p className="tabular shrink-0 text-2xl font-semibold leading-none text-ink">
                      {group.lines.reduce((n, l) => n + l.stillOwed, 0)}
                    </p>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </section>
        <PhoneGateActions
          sid={person.sid}
          dueCount={dueCount}
          heldUnits={heldUnits}
        />
      </div>
    </PhoneGate>
  );
}
