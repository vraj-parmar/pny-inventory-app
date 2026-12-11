"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";

import {
  refreshHeldAction,
  submitReturnAction,
} from "@/app/(app)/person/[sid]/return/actions";
import { ShelvingListView } from "@/components/desk/shelving-list";
import { Button } from "@/components/ui/button";
import { Card, Notice } from "@/components/ui/card";
import type { HeldGroup, HeldLine, PersonDesk } from "@/lib/services/desk";
import type { ShelvingList } from "@/lib/services/returns";
import { formatDay } from "@/lib/dates";

/**
 * Taking things back.
 *
 * A BOX CAME BACK AS ONE OBJECT, so the desk's question is "did Box 901 come
 * back?" — one tap — not eight quantity fields a volunteer has to agree with
 * while a queue waits. The contents sit behind a disclosure for the case that
 * actually needs them: something is missing or broken and the count has to be
 * argued with.
 *
 * Opening the contents does not undo the box-level answer, it refines it. "All
 * back" fills every line; adjusting one afterwards leaves the rest alone and
 * the header stops claiming the box is complete, because it no longer is.
 */

interface Entry {
  qtyGood: number;
  qtyDamaged: number;
  qtyLost: number;
  note?: string;
}

/** Entries are keyed per (box, item): one prop can be owed from two boxes. */
const entryKey = (boxId: string | null, itemId: string) => `${boxId ?? ""} ${itemId}`;

export function ReturnFlow({
  initial,
  onStart,
}: {
  initial: PersonDesk;
  /**
   * Called the moment the return is submitted, before the request goes, so
   * `ReturnDesk` knows the return the revalidated page finds is this
   * screen's own (see collect-desk.tsx for the full story).
   */
  onStart?: () => void;
}) {
  const router = useRouter();
  const [desk, setDesk] = useState(initial);
  const [entries, setEntries] = useState<Map<string, Entry>>(new Map());
  const [shelving, setShelving] = useState<ShelvingList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const [requestId] = useState(() => crypto.randomUUID());

  const totalUnits = useMemo(
    () =>
      [...entries.values()].reduce(
        (sum, e) => sum + e.qtyGood + e.qtyDamaged + e.qtyLost,
        0,
      ),
    [entries],
  );

  /**
   * Over the cap is a blocking error, and the primary action goes with it. The
   * server re-checks under a lock regardless — the client is a convenience.
   */
  const overCap = useMemo(() => {
    for (const group of desk.held) {
      for (const line of group.lines) {
        const entry = entries.get(entryKey(group.boxId, line.itemId));
        if (!entry) continue;
        if (entry.qtyGood + entry.qtyDamaged + entry.qtyLost > line.stillOwed) return true;
      }
    }
    return false;
  }, [desk.held, entries]);

  const submit = () => {
    // Urgent, outside the transition: it must land before the revalidated
    // page can arrive with the request's response.
    onStart?.();
    startTransition(async () => {
      setError(null);

      // Summed per ITEM before submitting: the desk works box by box, the
      // service settles quantities and allocates FIFO by due date.
      const byItem = new Map<string, Entry & { itemId: string }>();
      for (const [key, entry] of entries) {
        const itemId = key.slice(key.indexOf(" ") + 1);
        const current = byItem.get(itemId);
        byItem.set(itemId, {
          itemId,
          qtyGood: (current?.qtyGood ?? 0) + entry.qtyGood,
          qtyDamaged: (current?.qtyDamaged ?? 0) + entry.qtyDamaged,
          qtyLost: (current?.qtyLost ?? 0) + entry.qtyLost,
          ...(entry.note ?? current?.note ? { note: entry.note ?? current?.note } : {}),
        });
      }

      const result = await submitReturnAction({
        requestId,
        personId: desk.person.id,
        lines: [...byItem.values()],
      });

      if (!result.ok) {
        setError(result.message);
        const fresh = await refreshHeldAction(desk.person.sid);
        if (fresh.ok && fresh.data) {
          setDesk(fresh.data);
          setEntries(new Map());
        }
        return;
      }
      setShelving(result.data);
    });
  };

  if (shelving) {
    return (
      <ShelvingListView
        list={shelving}
        onDone={() => router.push("/")}
        onCancelled={() => router.push(`/person/${encodeURIComponent(desk.person.sid)}`)}
      />
    );
  }

  if (desk.held.length === 0) {
    return (
      <Card tone="info">
        <p className="text-sm font-medium text-ink">
          {desk.person.firstName} is not holding anything.
        </p>
        <p className="mt-1 text-sm text-ink-soft">There is nothing to take back.</p>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      <ul className="space-y-4">
        {desk.held.map((group) =>
          group.boxId ? (
            <ReturnBox
              key={group.boxId}
              group={group}
              entries={entries}
              onChange={(next) => {
                setError(null);
                setEntries(next);
              }}
            />
          ) : (
            group.lines.map((line) => (
              <ReturnItem
                key={entryKey(null, line.itemId)}
                line={line}
                boxId={null}
                entry={entries.get(entryKey(null, line.itemId))}
                onChange={(entry) => {
                  setError(null);
                  setEntries((current) => {
                    const next = new Map(current);
                    const key = entryKey(null, line.itemId);
                    if (entry) next.set(key, entry);
                    else next.delete(key);
                    return next;
                  });
                }}
              />
            ))
          ),
        )}
      </ul>

      {error && <Notice>{error}</Notice>}

      <Button
        size="lg"
        block
        onClick={submit}
        disabled={pending || totalUnits === 0 || overCap || error !== null}
      >
        {pending
          ? "Taking it back…"
          : totalUnits === 0
            ? "Nothing entered yet"
            : `Take back ${totalUnits} unit${totalUnits === 1 ? "" : "s"}`}
      </Button>
    </div>
  );
}

function ReturnBox({
  group,
  entries,
  onChange,
}: {
  group: HeldGroup;
  entries: Map<string, Entry>;
  onChange: (next: Map<string, Entry>) => void;
}) {
  const [open, setOpen] = useState(false);

  const owed = group.lines.reduce((sum, line) => sum + line.stillOwed, 0);
  const entered = group.lines.reduce((sum, line) => {
    const entry = entries.get(entryKey(group.boxId, line.itemId));
    return sum + (entry ? entry.qtyGood + entry.qtyDamaged + entry.qtyLost : 0);
  }, 0);

  const complete = owed > 0 && entered === owed;
  const partial = entered > 0 && entered < owed;

  const allBack = () => {
    const next = new Map(entries);
    for (const line of group.lines) {
      if (line.stillOwed <= 0) continue;
      next.set(entryKey(group.boxId, line.itemId), {
        qtyGood: line.stillOwed,
        qtyDamaged: 0,
        qtyLost: 0,
      });
    }
    onChange(next);
  };

  const clear = () => {
    const next = new Map(entries);
    for (const line of group.lines) next.delete(entryKey(group.boxId, line.itemId));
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
            {group.lines.length} item{group.lines.length === 1 ? "" : "s"} · {owed} unit
            {owed === 1 ? "" : "s"} still owed
            {group.dueDate ? ` · due ${formatDay(group.dueDate)}` : ""}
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

      <div className="border-t border-line/70 px-4 pb-4 pt-2">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          className="min-h-11 text-sm font-medium text-ink-faint"
        >
          {open ? "Hide the contents" : "Something missing or damaged?"}
        </button>

        {open && (
          <ul className="mt-2 space-y-3">
            {group.lines.map((line) => (
              <ReturnItem
                key={entryKey(group.boxId, line.itemId)}
                line={line}
                boxId={group.boxId}
                showBags={false}
                entry={entries.get(entryKey(group.boxId, line.itemId))}
                onChange={(entry) => {
                  const next = new Map(entries);
                  const key = entryKey(group.boxId, line.itemId);
                  if (entry) next.set(key, entry);
                  else next.delete(key);
                  onChange(next);
                }}
              />
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}

/**
 * One outstanding item.
 *
 * The number shown is STILL OWED — never gross, never the item total. When some
 * units are awaiting the end-of-day check the row says so explicitly, because a
 * reduced figure otherwise looks like data loss and somebody starts hunting a
 * bug that is not there.
 *
 * Damage and loss are behind a disclosure, so the common case — everything came
 * back fine — stays one tap.
 */
function ReturnItem({
  line,
  boxId,
  entry,
  onChange,
  showBags = true,
}: {
  line: HeldLine;
  boxId: string | null;
  entry: Entry | undefined;
  onChange: (entry: Entry | null) => void;
  showBags?: boolean;
}) {
  const [showProblem, setShowProblem] = useState(
    Boolean(entry && (entry.qtyDamaged > 0 || entry.qtyLost > 0)),
  );

  const good = entry?.qtyGood ?? 0;
  const damaged = entry?.qtyDamaged ?? 0;
  const lost = entry?.qtyLost ?? 0;
  const total = good + damaged + lost;
  const overCap = total > line.stillOwed;

  const update = (next: Partial<Entry>) => {
    const merged: Entry = {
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
      className={`rounded-control border p-4 ${
        overCap ? "border-danger bg-danger-soft" : total > 0 ? "border-brand" : "border-line"
      } bg-surface`}
      // `boxId` is not rendered; it is the half of the key that makes two rows
      // for the same prop from two boxes distinguishable.
      data-box={boxId ?? ""}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-base font-medium text-ink">{line.name}</p>
          <p className="text-sm text-ink-soft">
            <span className="tabular font-mono">{line.code}</span>
            {showBags && line.bags.length > 0
              ? ` · ${line.bags.map((b) => `Bag ${b}`).join(" or ")}`
              : ""}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="tabular text-2xl font-semibold leading-none text-ink">{line.stillOwed}</p>
          <p className="text-xs text-ink-faint">still owed</p>
        </div>
      </div>

      {/* Explains a reduced figure so it does not read as data loss. */}
      {line.awaitingEod > 0 && (
        <p className="mt-2 text-xs font-medium text-info">
          {line.awaitingEod} handed back · awaiting the end-of-day check
        </p>
      )}

      {line.stillOwed > 0 && (
        <div className="mt-3 space-y-3 border-t border-line pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <Qty
              label="Returning"
              value={good}
              max={line.stillOwed - damaged - lost}
              onChange={(value) => update({ qtyGood: value })}
            />
            <button
              type="button"
              onClick={() => update({ qtyGood: line.stillOwed - damaged - lost })}
              className="min-h-11 rounded-control border border-line px-3 text-sm font-medium text-ink-soft"
            >
              All {line.stillOwed}
            </button>
            {total > 0 && (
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
              className="min-h-11 text-sm font-medium text-warn"
            >
              Report damage or loss
            </button>
          ) : (
            <div className="space-y-2 rounded-control border border-warn/30 bg-warn-soft p-3">
              <div className="flex flex-wrap gap-3">
                <Qty
                  label="Damaged"
                  value={damaged}
                  max={line.stillOwed - good - lost}
                  onChange={(value) => update({ qtyDamaged: value })}
                />
                <Qty
                  label="Lost"
                  value={lost}
                  max={line.stillOwed - good - damaged}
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
              That is {total} but they only owe {line.stillOwed}.
            </p>
          )}
        </div>
      )}
    </li>
  );
}

function Qty({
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
        onChange={(event) => onChange(Math.max(0, Number.parseInt(event.target.value, 10) || 0))}
        className="tabular mt-1 h-12 w-24 rounded-control border border-line bg-surface text-center text-base font-semibold text-ink"
      />
    </label>
  );
}
