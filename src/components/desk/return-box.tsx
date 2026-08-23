"use client";

import { useState } from "react";

import type { OutstandingGroup } from "@/lib/services/checkin";
import { ReturnLine, entryKey, type ReturnEntry } from "@/components/desk/return-line";

/**
 * A box coming back, as one thing.
 *
 * PROPS ARE WORKED AT BOX LEVEL. A box went out packed and comes back packed,
 * so the desk's job is "did Box 12 come back?" — one tap — not eight quantity
 * fields the volunteer has to agree with while a queue waits. The contents sit
 * behind a disclosure for the case that actually needs them: something is
 * missing or broken, and the count has to be argued with.
 *
 * Opening the contents does not undo the box-level answer; it refines it. So
 * "all back" fills every line, and adjusting one line afterwards leaves the
 * rest alone. The header then stops claiming the box is complete, because it
 * no longer is.
 */
export function ReturnBox({
  group,
  entries,
  onChange,
}: {
  group: OutstandingGroup;
  entries: Map<string, ReturnEntry>;
  onChange: (next: Map<string, ReturnEntry>) => void;
}) {
  const [open, setOpen] = useState(false);

  const owed = group.items.reduce((sum, item) => sum + item.stillOwed, 0);
  const entered = group.items.reduce((sum, item) => {
    const entry = entries.get(entryKey(item.boxId, item.itemId));
    return sum + (entry ? entry.qtyGood + entry.qtyDamaged + entry.qtyLost : 0);
  }, 0);

  const complete = owed > 0 && entered === owed;
  const partial = entered > 0 && entered < owed;

  const setEntry = (key: string, entry: ReturnEntry | null) => {
    const next = new Map(entries);
    if (entry) next.set(key, entry);
    else next.delete(key);
    onChange(next);
  };

  /** Everything back, in good condition — the overwhelmingly common answer. */
  const allBack = () => {
    const next = new Map(entries);
    for (const item of group.items) {
      const key = entryKey(item.boxId, item.itemId);
      if (item.stillOwed <= 0) continue;
      next.set(key, {
        itemId: item.itemId,
        boxId: item.boxId,
        qtyGood: item.stillOwed,
        qtyDamaged: 0,
        qtyLost: 0,
      });
    }
    onChange(next);
  };

  const clear = () => {
    const next = new Map(entries);
    for (const item of group.items) next.delete(entryKey(item.boxId, item.itemId));
    onChange(next);
  };

  return (
    <li
      className={`rounded-card border ${
        complete
          ? "border-ok bg-ok-soft"
          : partial
            ? "border-brand bg-brand-soft"
            : "border-line bg-surface"
      }`}
    >
      <div className="flex items-start justify-between gap-3 p-4">
        <div className="min-w-0">
          <p className="text-lg font-semibold text-ink">Box {group.boxLabel}</p>
          <p className="mt-0.5 text-sm text-ink-soft">
            {group.items.length} item{group.items.length === 1 ? "" : "s"} · {owed} unit
            {owed === 1 ? "" : "s"} still owed
          </p>
          {partial && (
            <p className="mt-1 text-sm font-medium text-brand">
              {entered} of {owed} accounted for
            </p>
          )}
        </div>

        <div className="shrink-0">
          {complete ? (
            <button
              type="button"
              onClick={clear}
              className="min-h-12 rounded-control border border-ok bg-surface px-4 text-sm font-semibold text-ok"
            >
              ✓ All back
            </button>
          ) : (
            <button
              type="button"
              onClick={allBack}
              className="min-h-12 rounded-control bg-brand px-4 text-sm font-semibold text-white"
            >
              All back
            </button>
          )}
        </div>
      </div>

      <div className="border-t border-line/70 px-4 pb-3 pt-2">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="min-h-11 text-sm font-medium text-ink-faint"
        >
          {open ? "Hide the contents" : "Something missing or damaged?"}
        </button>

        {open && (
          <ul className="mt-2 space-y-2">
            {group.items.map((item) => (
              <ReturnLine
                key={entryKey(item.boxId, item.itemId)}
                item={item}
                showWhere={false}
                entry={entries.get(entryKey(item.boxId, item.itemId))}
                onChange={(entry) => setEntry(entryKey(item.boxId, item.itemId), entry)}
              />
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}
