"use client";

import { useEffect, useState, useTransition } from "react";

import type { PickableItem } from "@/app/(app)/desk/check-out/actions";
import { searchItemsAction } from "@/app/(app)/desk/check-out/actions";

export interface BasketLine {
  item: PickableItem;
  qty: number;
  /**
   * The box this line came out of, when it came from one. Props are settled
   * box by box at the return desk, so the origin has to survive the basket.
   * Null for anything the volunteer added loose.
   */
  boxId?: string | null;
  /** The box's label, so the basket can group without another lookup. */
  boxLabel?: string | null;
}

/**
 * Item selection (FR-16, FR-23).
 *
 * Zero-available items stay VISIBLE but unselectable. Hiding them makes the
 * volunteer think the item does not exist and go looking for it; showing them
 * greyed with "all out" answers the question immediately.
 *
 * The quantity cap here is a convenience — the server re-checks it under a row
 * lock, because between choosing and confirming another desk may have taken the
 * last one.
 */
export function ItemStep({
  personId,
  eventId,
  basket,
  onChange,
  onNext,
  onBack,
}: {
  personId?: string;
  /** The chosen day, so a box label names the right one of a lead's boxes. */
  eventId?: string | null;
  basket: BasketLine[];
  onChange: (basket: BasketLine[]) => void;
  onNext: () => void;
  onBack: () => void;
}) {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<PickableItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const timer = setTimeout(() => {
      startTransition(async () => {
        const result = await searchItemsAction(query, personId, eventId);
        if (result.ok) {
          setItems(result.data);
          setError(null);
        } else {
          setError(result.message);
        }
      });
    }, 200);
    return () => clearTimeout(timer);
  }, [query, personId, eventId]);

  const inBasket = new Map(basket.map((line) => [line.item.id, line.qty]));

  const setQty = (item: PickableItem, qty: number) => {
    const clamped = Math.max(0, Math.min(qty, item.available));
    const next = basket.filter((line) => line.item.id !== item.id);
    if (clamped > 0) next.push({ item, qty: clamped });
    onChange(next);
  };

  const totalUnits = basket.reduce((sum, line) => sum + line.qty, 0);

  return (
    <div className="space-y-4">
      <input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search code or name — e.g. C-014 or dhoti"
        aria-label="Search items"
        className="min-h-12 w-full rounded-control border border-line bg-surface px-4 text-base text-ink placeholder:text-ink-faint"
      />

      {basket.length > 0 && (
        <section className="rounded-card border border-brand/30 bg-brand-soft p-4">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-brand">
            Collecting — {totalUnits} unit{totalUnits === 1 ? "" : "s"}
          </h3>
          <ul className="mt-2 space-y-1.5">
            {basket.map((line) => (
              <li key={line.item.id} className="flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0 truncate text-ink">
                  <span className="tabular font-mono font-semibold">{line.item.code}</span>{" "}
                  {line.item.name}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <span className="tabular font-semibold text-ink">×{line.qty}</span>
                  <button
                    type="button"
                    onClick={() => setQty(line.item, 0)}
                    className="min-h-9 rounded-md px-2 text-sm font-medium text-danger"
                  >
                    Remove
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {error && (
        <p role="alert" className="text-sm font-medium text-danger">
          {error}
        </p>
      )}

      <ul className="space-y-2">
        {items.map((item) => {
          const qty = inBasket.get(item.id) ?? 0;
          const soldOut = item.available <= 0;

          return (
            <li
              key={item.id}
              className={`rounded-card border p-4 ${
                qty > 0 ? "border-brand bg-brand-soft" : "border-line bg-surface"
              } ${soldOut ? "opacity-70" : ""}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="tabular font-mono text-sm font-semibold text-brand">
                    {item.code}
                  </p>
                  <p className="truncate font-medium text-ink">{item.name}</p>
                  {item.where.length > 0 ? (
                    <p className="mt-0.5 text-sm font-medium text-ink">
                      {item.where.join(" · ")}
                    </p>
                  ) : (
                    <p className="mt-0.5 text-sm text-ink-faint">Not in a box or bag</p>
                  )}
                </div>
                <div className="shrink-0 text-right">
                  <p
                    className={`tabular text-xl font-semibold leading-none ${
                      soldOut ? "text-warn" : "text-ok"
                    }`}
                  >
                    {item.available}
                  </p>
                  <p className="text-xs text-ink-faint">available</p>
                </div>
              </div>

              {soldOut ? (
                <p className="mt-3 text-sm font-medium text-warn">
                  All {item.onLoan} out — nothing to collect
                </p>
              ) : (
                <div className="mt-3 flex items-center gap-2">
                  <Stepper
                    value={qty}
                    max={item.available}
                    onChange={(next) => setQty(item, next)}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {items.length === 0 && !pending && (
        <p className="py-8 text-center text-sm text-ink-faint">
          {query ? "No items match that search." : "No items in the catalogue yet."}
        </p>
      )}

      <div className="sticky bottom-20 flex gap-3 md:bottom-4">
        <button
          type="button"
          onClick={onNext}
          disabled={basket.length === 0}
          className="min-h-14 flex-1 rounded-control bg-brand px-5 text-base font-semibold text-white shadow-lg disabled:opacity-50"
        >
          {basket.length === 0
            ? "Choose at least one item"
            : `Continue — ${totalUnits} unit${totalUnits === 1 ? "" : "s"}`}
        </button>
        <button
          type="button"
          onClick={onBack}
          className="min-h-14 rounded-control border border-line bg-surface px-4 text-base font-medium text-ink-soft"
        >
          Back
        </button>
      </div>
    </div>
  );
}

/**
 * Steppers plus a typable field: tapping + eleven times is slow, and the
 * quantities here go up to 150.
 */
function Stepper({
  value,
  max,
  onChange,
}: {
  value: number;
  max: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => onChange(value - 1)}
        disabled={value <= 0}
        aria-label="Fewer"
        className="flex h-12 w-12 items-center justify-center rounded-control border border-line bg-surface text-xl font-semibold text-ink disabled:opacity-40"
      >
        −
      </button>
      <input
        type="number"
        inputMode="numeric"
        min={0}
        max={max}
        value={value === 0 ? "" : value}
        placeholder="0"
        onChange={(event) => onChange(Number.parseInt(event.target.value, 10) || 0)}
        aria-label="Quantity"
        className="tabular h-12 w-20 rounded-control border border-line bg-surface text-center text-base font-semibold text-ink"
      />
      <button
        type="button"
        onClick={() => onChange(value + 1)}
        disabled={value >= max}
        aria-label="More"
        className="flex h-12 w-12 items-center justify-center rounded-control border border-line bg-surface text-xl font-semibold text-ink disabled:opacity-40"
      >
        +
      </button>
      <span className="text-xs text-ink-faint">of {max}</span>
    </div>
  );
}
