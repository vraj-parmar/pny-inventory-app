"use client";

import type { DueForEvent, Entitlements } from "@/lib/services/entitlements";
import { Card } from "@/components/ui/card";

/**
 * What this person is owed, which day they have come for, and which of it they
 * are actually taking now.
 *
 * ONE EVENT AT A TIME. Nobody collects for Procession Day and Parade Day in the
 * same visit, so picking the day narrows everything that follows — and tapping
 * the chosen day again clears it. Picking the wrong day is the easy mistake to
 * make at speed, so the way out has to be the control that caused it.
 *
 * WITHIN a day, each box and each costume ticks independently, because they are
 * not always collected together — somebody may take their group's box today and
 * come back for their own costume. Everything starts ticked, since taking the
 * lot is the common case and unticking is the exception; that way the quick
 * path stays two taps and the awkward path is still possible.
 *
 * Everything here is still outstanding. Collected boxes and costumes never
 * arrive — `getEntitlements` drops them — so this list only ever shrinks as the
 * day goes on, and an event with nothing left disappears with them.
 */

/** Stable keys so the basket can be rebuilt from a selection. */
export const boxKey = (boxId: string) => `box:${boxId}`;
export const costumeKey = (itemId: string) => `costume:${itemId}`;

export function keysForEvent(event: DueForEvent): string[] {
  return [
    ...event.boxes.map((b) => boxKey(b.boxId)),
    ...event.costumes.map((c) => costumeKey(c.itemId)),
  ];
}

export function EntitlementsPanel({
  data,
  selectedEventId,
  selected,
  onSelectEvent,
  onToggle,
}: {
  data: Entitlements;
  selectedEventId: string | null;
  selected: ReadonlySet<string>;
  onSelectEvent: (eventId: string) => void;
  onToggle: (key: string) => void;
}) {
  if (data.isEmpty) {
    /**
     * Two different situations, and the desk must not confuse them. Telling
     * somebody who collected an hour ago that nothing is allocated to them
     * reads as the system having lost their box, and the volunteer starts
     * hunting a fault that is not there. Both still allow extras.
     */
    return (
      <Card tone={data.alreadyCollected ? "ok" : "info"}>
        <p className="text-sm font-medium text-ink">
          {data.alreadyCollected
            ? `${data.person.firstName} has already collected everything.`
            : `Nothing is allocated to ${data.person.firstName}.`}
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
        const chosen = event.eventId === selectedEventId;
        const count = event.boxes.length + event.costumes.length;

        return (
          <Card
            key={event.eventId}
            padding="sm"
            tone={chosen ? "brand" : "plain"}
            className={chosen ? "border-brand" : ""}
          >
            <button
              type="button"
              onClick={() => onSelectEvent(event.eventId)}
              aria-pressed={chosen}
              className="flex w-full items-start gap-3 text-left"
            >
              <Tick on={chosen} round />
              <span className="min-w-0 flex-1">
                <span className="block text-base font-semibold text-ink">{event.eventName}</span>
                <span className="mt-0.5 block text-sm text-ink-soft">
                  {count} thing{count === 1 ? "" : "s"} · back by {event.date}
                </span>
              </span>
            </button>

            {chosen && (
              <div className="mt-3 space-y-2 border-t border-line pt-3">
                <p className="text-sm text-ink-soft">
                  Untick anything they are not taking now, or tap the day again
                  to clear it.
                </p>

                {event.boxes.map((box) => (
                  <Row
                    key={box.boxId}
                    on={selected.has(boxKey(box.boxId))}
                    onToggle={() => onToggle(boxKey(box.boxId))}
                    title={`Box ${box.label}`}
                    detail={`${box.groupName ? `${box.groupName} · ` : ""}${box.lines.length} prop${
                      box.lines.length === 1 ? "" : "s"
                    }${box.isPacked ? "" : " · not packed yet"}`}
                  >
                    {box.lines.length > 0 && (
                      <details className="mt-1">
                        <summary className="cursor-pointer text-sm text-ink-faint">
                          What is in it
                        </summary>
                        <ul className="mt-1 space-y-0.5 text-sm">
                          {box.lines.map((line) => (
                            <li key={line.itemId} className="flex justify-between gap-3">
                              <span className="text-ink">
                                <span className="tabular font-mono text-ink-faint">{line.code}</span>{" "}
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
                  </Row>
                ))}

                {event.costumes.map((costume) => (
                  <Row
                    key={costume.itemId}
                    on={selected.has(costumeKey(costume.itemId))}
                    onToggle={() => onToggle(costumeKey(costume.itemId))}
                    title={
                      costume.bags.length > 0
                        ? costume.bags.map((b) => `Bag ${b}`).join(" or ")
                        : "Not in a bag yet"
                    }
                    detail={`${costume.code} ${costume.name} · ${costume.available} available`}
                  />
                ))}
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}

/**
 * One tickable thing. The whole row is the target — a bare checkbox is a poor
 * aim with cold hands, and the label is what somebody is looking at anyway.
 */
function Row({
  on,
  disabled,
  onToggle,
  title,
  detail,
  children,
}: {
  on: boolean;
  disabled?: boolean;
  onToggle: () => void;
  title: string;
  detail: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={`rounded-control border p-3 ${
        disabled
          ? "border-line bg-surface-sunken"
          : on
            ? "border-brand/40 bg-surface"
            : "border-line bg-surface"
      }`}
    >
      <button
        type="button"
        onClick={onToggle}
        disabled={disabled}
        aria-pressed={on}
        className="flex w-full items-start gap-3 text-left disabled:cursor-not-allowed"
      >
        <Tick on={on} />
        <span className="min-w-0 flex-1">
          <span
            className={`block text-base font-semibold ${
              disabled ? "text-ink-faint" : on ? "text-ink" : "text-ink-soft"
            }`}
          >
            {title}
          </span>
          <span className="mt-0.5 block text-sm text-ink-soft">{detail}</span>
        </span>
      </button>
      {children}
    </div>
  );
}

function Tick({ on, round }: { on: boolean; round?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center border-2 text-xs font-bold ${
        round ? "rounded-full" : "rounded"
      } ${on ? "border-brand bg-brand text-white" : "border-line-strong bg-surface text-transparent"}`}
    >
      ✓
    </span>
  );
}
