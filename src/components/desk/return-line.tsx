"use client";

import { useState } from "react";

import type { OutstandingItem } from "@/lib/services/checkin";

export interface ReturnEntry {
  itemId: string;
  /**
   * Which box this row came out of. The SERVICE stays item-level — it settles
   * quantities and allocates FIFO by due date, exactly as before — but the desk
   * works box by box, so the entry has to remember which row the volunteer
   * actually touched. Several entries can share an itemId across boxes.
   */
  boxId: string | null;
  qtyGood: number;
  qtyDamaged: number;
  qtyLost: number;
  note?: string;
}

/** Entries are keyed per (box, item): one prop can be owed from two boxes. */
export const entryKey = (boxId: string | null, itemId: string) => `${boxId ?? ""}\u0000${itemId}`;

/**
 * One outstanding item during check-in (FR-30 to FR-34, FR-40, FR-41).
 *
 * The number shown is STILL OWED — never gross, never the item total. When some
 * units are awaiting the EoD check the row says so explicitly, because a
 * reduced figure otherwise looks like data loss and someone starts hunting a
 * bug that is not there.
 *
 * Damage and loss are behind a disclosure, so the common case — everything came
 * back fine — is one tap.
 */
export function ReturnLine({
  item,
  entry,
  onChange,
  showWhere = true,
}: {
  item: OutstandingItem;
  entry: ReturnEntry | undefined;
  onChange: (entry: ReturnEntry | null) => void;
  /** Off inside a box, where the heading already says where it came from. */
  showWhere?: boolean;
}) {
  const [showProblem, setShowProblem] = useState(
    Boolean(entry && (entry.qtyDamaged > 0 || entry.qtyLost > 0)),
  );

  const good = entry?.qtyGood ?? 0;
  const damaged = entry?.qtyDamaged ?? 0;
  const lost = entry?.qtyLost ?? 0;
  const total = good + damaged + lost;
  const selected = total > 0;
  const overCap = total > item.stillOwed;

  const update = (next: Partial<ReturnEntry>) => {
    const merged: ReturnEntry = {
      itemId: item.itemId,
      boxId: item.boxId,
      qtyGood: good,
      qtyDamaged: damaged,
      qtyLost: lost,
      ...(entry?.note !== undefined ? { note: entry.note } : {}),
      ...next,
    };
    const sum = merged.qtyGood + merged.qtyDamaged + merged.qtyLost;
    onChange(sum > 0 ? merged : null);
  };

  return (
    <li
      className={`rounded-card border p-4 ${
        overCap
          ? "border-danger bg-danger-soft"
          : selected
            ? "border-brand bg-brand-soft"
            : "border-line bg-surface"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="tabular font-mono text-sm font-semibold text-brand">{item.code}</p>
          <p className="truncate font-medium text-ink">{item.name}</p>
          {showWhere &&
            (item.where.length > 0 ? (
              <p className="mt-0.5 text-sm font-medium text-ink">{item.where.join(" · ")}</p>
            ) : (
              <p className="mt-0.5 text-sm text-ink-faint">Not in a box or bag</p>
            ))}
          {item.dueDate && (
            <p className="mt-0.5 text-xs text-ink-faint">Due {item.dueDate}</p>
          )}
        </div>
        <div className="shrink-0 text-right">
          <p className="tabular text-2xl font-semibold leading-none text-ink">
            {item.stillOwed}
          </p>
          <p className="text-xs text-ink-faint">still owed</p>
        </div>
      </div>

      {/* Explains a reduced figure so it does not read as data loss. */}
      {item.awaitingEod > 0 && (
        <p className="mt-2 text-xs font-medium text-info">
          {item.awaitingEod} handed back · awaiting end-of-day check
        </p>
      )}

      {item.stillOwed > 0 && (
        <div className="mt-3 space-y-3 border-t border-line pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <QuantityInput
              label="Returning"
              value={good}
              max={item.stillOwed - damaged - lost}
              onChange={(value) => update({ qtyGood: value })}
            />
            <button
              type="button"
              onClick={() => update({ qtyGood: item.stillOwed - damaged - lost })}
              className="min-h-11 rounded-control border border-line px-3 text-sm font-medium text-ink-soft"
            >
              All {item.stillOwed}
            </button>
            {selected && (
              <button
                type="button"
                onClick={() => onChange(null)}
                className="min-h-11 px-2 text-sm font-medium text-danger"
              >
                Clear
              </button>
            )}
          </div>

          {!showProblem ? (
            <button
              type="button"
              onClick={() => setShowProblem(true)}
              className="text-sm font-medium text-warn"
            >
              Report damage or loss
            </button>
          ) : (
            <div className="space-y-2 rounded-control border border-warn/30 bg-warn-soft p-3">
              <div className="flex flex-wrap gap-3">
                <QuantityInput
                  label="Damaged"
                  value={damaged}
                  max={item.stillOwed - good - lost}
                  onChange={(value) => update({ qtyDamaged: value })}
                />
                <QuantityInput
                  label="Lost"
                  value={lost}
                  max={item.stillOwed - good - damaged}
                  onChange={(value) => update({ qtyLost: value })}
                />
              </div>
              {(damaged > 0 || lost > 0) && (
                <input
                  value={entry?.note ?? ""}
                  onChange={(event) => update({ note: event.target.value })}
                  placeholder="What happened?"
                  className="min-h-11 w-full rounded-control border border-line bg-surface px-3 text-base text-ink"
                />
              )}
              <p className="text-xs text-ink-soft">
                Damaged and lost units settle the loan — they owe nothing more —
                but neither goes back into available stock.
              </p>
            </div>
          )}

          {overCap && (
            <p role="alert" className="text-sm font-semibold text-danger">
              That is {total} but they only owe {item.stillOwed}.
            </p>
          )}
        </div>
      )}
    </li>
  );
}

function QuantityInput({
  label,
  value,
  max,
  onChange,
}: {
  label: string;
  value: number;
  max: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="block">
      <span className="block text-xs font-medium text-ink-soft">{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={0}
        max={Math.max(0, max)}
        value={value === 0 ? "" : value}
        placeholder="0"
        onChange={(event) =>
          onChange(Math.max(0, Number.parseInt(event.target.value, 10) || 0))
        }
        className="tabular mt-1 h-12 w-24 rounded-control border border-line bg-surface text-center text-base font-semibold text-ink"
      />
    </label>
  );
}
