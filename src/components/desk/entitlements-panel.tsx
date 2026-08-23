"use client";

import type { Entitlements } from "@/lib/services/entitlements";
import { Card } from "@/components/ui/card";

/**
 * What this person is owed, and which day they have come for.
 *
 * The screen the desk exists for. A volunteer types a SID and reads this out
 * without asking a question, because most people do not know what they are
 * supposed to collect.
 *
 * ONE EVENT AT A TIME. Somebody collects for Procession Day or for Parade Day,
 * never both in one visit, so picking the day fills the basket with exactly
 * that day's things. Showing everything at once would mean the volunteer had to
 * delete the other day's items back out again, one at a time, under queue
 * pressure.
 *
 * Every event stays visible and choosable whatever today's date is. Collecting
 * four days early is ordinary; a date filter would tell them they are owed
 * nothing.
 */
export function EntitlementsPanel({
  data,
  selectedEventId,
  onSelect,
}: {
  data: Entitlements;
  selectedEventId: string | null;
  onSelect: (eventId: string) => void;
}) {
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
    <div className="space-y-3">
      <p className="text-sm font-medium text-ink">
        {data.events.length === 1
          ? "They are here to collect for:"
          : "Which day have they come to collect for?"}
      </p>

      {data.events.map((event) => {
        const selected = event.eventId === selectedEventId;
        const count =
          event.boxes.reduce((n, b) => n + b.lines.length, 0) + event.costumes.length;

        return (
          <Card
            key={event.eventId}
            padding="sm"
            tone={selected ? "brand" : "plain"}
            className={selected ? "border-brand" : ""}
          >
            {/* The whole card is the target — a 44px radio is not enough with
                cold hands, and the contents are what somebody is aiming at. */}
            <button
              type="button"
              onClick={() => onSelect(event.eventId)}
              aria-pressed={selected}
              className="flex w-full items-start gap-3 text-left"
            >
              <span
                aria-hidden="true"
                className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 text-xs font-bold ${
                  selected
                    ? "border-brand bg-brand text-white"
                    : "border-line-strong bg-surface text-transparent"
                }`}
              >
                ✓
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-base font-semibold text-ink">
                  {event.eventName}
                </span>
                <span className="mt-0.5 block text-sm text-ink-soft">
                  {count} item{count === 1 ? "" : "s"} · back by {event.date}
                </span>
              </span>
            </button>

            {selected && (
              <div className="mt-3 space-y-2 border-t border-line pt-3">
                {event.boxes.map((box) => (
                  <div key={box.boxId}>
                    <p className="text-base font-semibold text-ink">
                      Box {box.label}
                      {box.collectedAt && (
                        <span className="ml-2 rounded-full bg-warn-soft px-2 py-0.5 text-xs font-medium text-warn">
                          Already collected
                        </span>
                      )}
                    </p>
                    <p className="text-sm text-ink-soft">
                      {box.groupName ? `${box.groupName} · ` : ""}
                      {box.lines.length} prop{box.lines.length === 1 ? "" : "s"}
                      {!box.isPacked && (
                        <span className="font-medium text-warn"> · not packed yet</span>
                      )}
                    </p>
                    {box.lines.length > 0 && (
                      <details className="mt-1">
                        <summary className="cursor-pointer text-sm text-ink-faint">
                          What is in it
                        </summary>
                        <ul className="mt-1 space-y-0.5 text-sm">
                          {box.lines.map((line) => (
                            <li key={line.itemId} className="flex justify-between gap-3">
                              <span className="text-ink">
                                <span className="tabular font-mono text-ink-faint">
                                  {line.code}
                                </span>{" "}
                                {line.name}
                              </span>
                              <span className="tabular shrink-0 text-ink-soft">
                                ×{line.plannedQty}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                ))}

                {event.costumes.map((costume) => (
                  <div key={costume.itemId}>
                    <p className="font-medium text-ink">
                      <span className="tabular font-mono text-brand">{costume.code}</span>{" "}
                      {costume.name}
                    </p>
                    <p className="text-sm">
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
                ))}
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}
