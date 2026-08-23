import type { Entitlements } from "@/lib/services/entitlements";
import { Card } from "@/components/ui/card";

/**
 * What this person is owed, across every event at once.
 *
 * The screen the desk exists for. A volunteer types a SID and must be able to
 * read this out without asking a single question, because most people do not
 * know what they are supposed to collect.
 *
 * Ordering is deliberate. The BOX comes first and shows its label largest,
 * because that is one physical object somebody fetches; its contents are
 * secondary and collapsed. A COSTUME shows the bag to open beside it, because
 * that is the only thing standing between the volunteer and finding it.
 *
 * EVERY event is listed regardless of today's date. Somebody collecting four
 * days early is ordinary, and a date filter here would tell them they are owed
 * nothing.
 */
export function EntitlementsPanel({ data }: { data: Entitlements }) {
  if (data.isEmpty) {
    return (
      <Card tone="info">
        <p className="text-sm font-medium text-ink">
          Nothing is allocated to {data.person.firstName}.
        </p>
        <p className="mt-1 text-sm text-ink-soft">
          That is not a problem — carry on and add whatever they have come for.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {data.events.map((event) => (
        <section key={event.eventId}>
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-brand">
              {event.eventName}
            </h2>
            <span className="text-xs text-ink-faint">back by {event.date}</span>
          </div>

          <div className="space-y-2">
            {event.boxes.map((box) => (
              <Card key={box.boxId} padding="sm" tone={box.collectedAt ? "warn" : "plain"}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-lg font-semibold text-ink">Box {box.label}</p>
                    <p className="mt-0.5 text-sm text-ink-soft">
                      {box.groupName ? `${box.groupName} · ` : ""}
                      {box.lines.length} prop{box.lines.length === 1 ? "" : "s"}
                      {!box.isPacked && (
                        <span className="font-medium text-warn"> · not packed yet</span>
                      )}
                    </p>
                  </div>
                  {box.collectedAt && (
                    <span className="shrink-0 rounded-full bg-warn-soft px-2.5 py-0.5 text-xs font-medium text-warn">
                      Already collected
                    </span>
                  )}
                </div>

                {box.lines.length > 0 && (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-sm text-ink-soft">
                      What is in it
                    </summary>
                    <ul className="mt-1.5 space-y-1 text-sm">
                      {box.lines.map((line) => (
                        <li key={line.itemId} className="flex justify-between gap-3">
                          <span className="text-ink">
                            <span className="tabular font-mono text-ink-faint">{line.code}</span>{" "}
                            {line.name}
                          </span>
                          <span className="tabular shrink-0 text-ink-soft">×{line.plannedQty}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </Card>
            ))}

            {event.costumes.map((costume) => (
              <Card key={costume.itemId} padding="sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-medium text-ink">
                      <span className="tabular font-mono text-brand">{costume.code}</span>{" "}
                      {costume.name}
                    </p>
                    <p className="mt-0.5 text-sm">
                      {costume.bags.length > 0 ? (
                        <span className="font-medium text-ink">
                          {costume.bags.length === 1 ? "Bag " : "Bags "}
                          {costume.bags.join(", ")}
                        </span>
                      ) : (
                        <span className="text-warn">Not in a bag yet</span>
                      )}
                      <span className="text-ink-faint"> · {costume.available} available</span>
                    </p>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
