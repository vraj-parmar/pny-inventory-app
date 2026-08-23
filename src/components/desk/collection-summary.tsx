"use client";

import type { DueForEvent } from "@/lib/services/entitlements";
import { boxKey, costumeKey } from "@/components/desk/entitlements-panel";
import { Card } from "@/components/ui/card";

/**
 * A reminder of what was ticked, for the screen where extras get added.
 *
 * Deliberately the SAME shape as the day picker — box label first, then bag
 * labels — so the volunteer is reading the same thing twice rather than
 * translating between two layouts mid-transaction. It is a summary, not a
 * second place to change the selection: one editable copy of a decision is
 * enough, and two invites disagreement about which is real.
 */
export function CollectionSummary({
  event,
  selected,
}: {
  event: DueForEvent;
  selected: ReadonlySet<string>;
}) {
  const boxes = event.boxes.filter((b) => selected.has(boxKey(b.boxId)));
  const costumes = event.costumes.filter((c) => selected.has(costumeKey(c.itemId)));

  if (boxes.length === 0 && costumes.length === 0) {
    return (
      <Card tone="info" padding="sm">
        <p className="text-sm font-medium text-ink">{event.eventName}</p>
        <p className="mt-0.5 text-sm text-ink-soft">
          Nothing from their list — anything added below is extra.
        </p>
      </Card>
    );
  }

  return (
    <Card tone="brand" padding="sm">
      <p className="text-sm font-semibold text-brand">{event.eventName}</p>
      <ul className="mt-2 space-y-1.5">
        {boxes.map((box) => (
          <li key={box.boxId}>
            <p className="text-base font-semibold text-ink">Box {box.label}</p>
            <p className="text-sm text-ink-soft">
              {box.groupName ? `${box.groupName} · ` : ""}
              {box.lines.length} prop{box.lines.length === 1 ? "" : "s"}
            </p>
          </li>
        ))}
        {costumes.map((costume) => (
          <li key={costume.itemId}>
            <p className="text-base font-semibold text-ink">
              {costume.bags.length > 0
                ? costume.bags.map((b) => `Bag ${b}`).join(" or ")
                : "Not in a bag yet"}
            </p>
            <p className="text-sm text-ink-soft">
              <span className="tabular font-mono">{costume.code}</span> {costume.name}
            </p>
          </li>
        ))}
      </ul>
    </Card>
  );
}
