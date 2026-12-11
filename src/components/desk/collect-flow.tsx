"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";

import {
  cancelCollectionAction,
  confirmCollectionAction,
  refreshDeskAction,
  searchExtrasAction,
  type ExtraItem,
} from "@/app/(app)/person/[sid]/collect/actions";
import { FetchListView } from "@/components/desk/fetch-list";
import { PhoneCheck } from "@/components/desk/phone-check";
import { PlaceLabel } from "@/components/place-label";
import { Button } from "@/components/ui/button";
import { Card, Notice } from "@/components/ui/card";
import type { FetchList } from "@/lib/services/collect";
import type { DueForEvent, PersonDesk } from "@/lib/services/desk";
import { formatDay } from "@/lib/dates";

/**
 * Collecting, end to end.
 *
 * ONE DAY AT A TIME. Nobody collects for Procession Day and Parade Day in the
 * same visit, so choosing the day narrows everything after it — and tapping the
 * chosen day again clears it, because picking the wrong one is the easy mistake
 * to make at speed and the way out has to be the control that caused it.
 *
 * WITHIN a day, each box and each costume ticks on its own: somebody may take
 * their group's box today and come back for their costume later. Everything
 * starts ticked because taking the lot is the common case, so the quick path
 * stays two taps and the awkward path is still possible.
 *
 * The basket is DERIVED from the ticks, never edited alongside them. Two places
 * holding the same decision is how they end up disagreeing — which is exactly
 * what happened when a summary said "one costume" over a basket of 26 units.
 */

interface BasketLine {
  itemId: string;
  code: string;
  name: string;
  qty: number;
  boxId: string | null;
  boxLabel: string | null;
  bags: string[];
  /** True when a volunteer typed it in rather than it coming from an event. */
  extra: boolean;
  /** Ceiling for the stepper. Only meaningful for hand-added lines. */
  available: number;
}

const boxKey = (id: string) => `box:${id}`;
const costumeKey = (id: string) => `costume:${id}`;

export function CollectFlow({
  initial,
  today,
  onStart,
}: {
  initial: PersonDesk;
  today: string;
  /**
   * Called the moment Confirm is pressed, before the request goes. The
   * confirm revalidates the page, and the re-rendered page will find the
   * collection this screen has just opened; `CollectDesk` uses this to know
   * that collection is ours, not one left half-finished by somebody else.
   */
  onStart?: () => void;
}) {
  const router = useRouter();
  const [desk, setDesk] = useState(initial);
  const [eventId, setEventId] = useState<string | null>(
    // One day means there is nothing to choose between.
    initial.due.length === 1 ? initial.due[0]!.eventId : null,
  );
  /**
   * NOTHING IS PRE-SELECTED. The volunteer ticks what they are actually
   * handing over.
   *
   * This used to pre-tick everything for the day when there was only one day,
   * on the reasoning that a single event leaves nothing to choose between. But
   * choosing the DAY commits nothing, while choosing the ITEMS commits stock
   * and marks the allocation collected the moment Confirm is pressed — and the
   * screen arrived looking finished, with Confirm already live. A volunteer who
   * opened Collect just to see what somebody was due was two taps from
   * committing it, with nothing to untick in between.
   *
   * That is what was reported as "looking a SID up checks the costume out". The
   * lookup writes nothing — `lookupBySid` and `getPersonDesk` contain no writes
   * at all, and `collectedAt` is only ever written inside `confirmCollection` —
   * but from the desk it was indistinguishable, and four collections were left
   * stranded in AWAITING_HANDOVER on the first day of the festival.
   *
   * The cost is one tap per genuine collection. The benefit is that no
   * collection can be committed without somebody deliberately choosing it.
   */
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [extras, setExtras] = useState<BasketLine[]>([]);
  const [fetchList, setFetchList] = useState<FetchList | null>(null);
  const [error, setError] = useState<string | null>(null);
  /**
   * The CONFIRMATION happens on the person screen, which gates the way in here,
   * so asking again would be the same question twice in one visit.
   *
   * What survives is the hard half: nothing goes out to somebody with no number
   * on record at all. That holds whatever route brought them here — a bookmark,
   * a back button, a deep link — because an item lent to somebody unreachable
   * is an item that cannot be chased, and the desk is the last moment anyone
   * can fix it.
   */
  const [phoneOk, setPhoneOk] = useState(initial.person.phone !== null);
  const [pending, startTransition] = useTransition();

  /**
   * Minted when the form OPENS, not at submit. Minting at submit produces a
   * fresh id on every retry and defeats idempotency entirely — which is the
   * whole point on tent wifi.
   */
  const [requestId] = useState(() => crypto.randomUUID());

  const event = desk.due.find((e) => e.eventId === eventId) ?? null;
  const returnDate = event?.date ?? today;

  /** The basket, derived. Ticked containers expand; extras ride alongside. */
  const basket = useMemo<BasketLine[]>(() => {
    const lines: BasketLine[] = [];
    for (const box of event?.boxes ?? []) {
      if (!selected.has(boxKey(box.boxId))) continue;
      for (const line of box.lines) {
        lines.push({
          itemId: line.itemId,
          code: line.code,
          name: line.name,
          // `line.qty` is already the packed count where the box has been
          // counted, so a short pack charges the short number.
          //
          // Capped at what is on the shelf: a plan reserves nothing, so it can
          // outrun stock, and prefilling a doomed quantity lights up a button
          // that cannot succeed. The server re-checks under a lock anyway.
          qty: Math.min(line.qty, line.available),
          boxId: box.boxId,
          boxLabel: box.label,
          bags: [],
          extra: false,
          available: line.available,
        });
      }
    }
    for (const costume of event?.costumes ?? []) {
      if (!selected.has(costumeKey(costume.itemId))) continue;
      if (costume.available < 1) continue;
      lines.push({
        itemId: costume.itemId,
        code: costume.code,
        name: costume.name,
        qty: 1,
        boxId: null,
        boxLabel: null,
        bags: costume.bags,
        extra: false,
        available: costume.available,
      });
    }
    return [...lines, ...extras];
  }, [event, selected, extras]);

  const totalUnits = basket.reduce((sum, line) => sum + line.qty, 0);

  function chooseEvent(id: string) {
    setError(null);
    if (id === eventId) {
      // Tapping the chosen day again clears it. Extras survive: they were never
      // part of the day.
      setEventId(null);
      setSelected(new Set());
      return;
    }
    const next = desk.due.find((e) => e.eventId === id);
    if (!next) return;
    setEventId(id);
    // Choosing a DAY commits nothing; choosing the ITEMS commits stock. So
    // picking a day reveals what is due and ticks none of it, for the same
    // reason the initial state ticks none of it.
    setSelected(new Set());
  }

  function toggle(key: string) {
    setError(null);
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setSelected(next);
  }

  /**
   * Re-read after a refusal.
   *
   * Two desks serve one queue, so a screen opened a minute ago can be offering
   * a box somebody else has already handed over. The refusal alone leaves the
   * dead row sitting there and the volunteer presses the same doomed button
   * again; re-reading turns it into a screen that has repaired itself.
   */
  async function heal() {
    const fresh = await refreshDeskAction(desk.person.sid);
    if (!fresh.ok || !fresh.data) return;
    setDesk(fresh.data);

    const still = fresh.data.due.find((e) => e.eventId === eventId);
    if (!still) {
      setEventId(null);
      setSelected(new Set());
      return;
    }
    const live = new Set(keysFor(still));
    setSelected(new Set([...selected].filter((key) => live.has(key))));
  }

  const confirm = () => {
    // Urgent, outside the transition: it must land before the revalidated
    // page can arrive with the request's response.
    onStart?.();
    startTransition(async () => {
      setError(null);
      const result = await confirmCollectionAction({
        requestId,
        personId: desk.person.id,
        eventId,
        boxIds: (event?.boxes ?? [])
          .filter((b) => selected.has(boxKey(b.boxId)))
          .map((b) => b.boxId),
        costumeAllocationIds: (event?.costumes ?? [])
          .filter((c) => selected.has(costumeKey(c.itemId)))
          .map((c) => c.allocationId),
        lines: basket.map((line) => ({
          itemId: line.itemId,
          qty: line.qty,
          boxId: line.boxId,
          expectedReturnDate: returnDate,
        })),
      });

      if (!result.ok) {
        setError(result.message);
        // The commonest reason to land here is that the world moved.
        await heal();
        return;
      }
      setFetchList(result.data);
    });
  };

  if (fetchList) {
    return (
      <FetchListView
        list={fetchList}
        onDone={() => router.push("/")}
        onCancelled={() => router.push(`/person/${encodeURIComponent(desk.person.sid)}`)}
      />
    );
  }

  return (
    <div className="space-y-5">
      {desk.person.phone === null && (
        <PhoneCheck
          sid={desk.person.sid}
          firstName={desk.person.firstName}
          phone={null}
          confirmed={phoneOk}
          onConfirmed={() => setPhoneOk(true)}
        />
      )}

      {desk.due.length > 0 && (
        <section>
          <h2 className="mb-2 text-sm font-medium text-ink">
            {desk.due.length === 1
              ? "They are here to collect for:"
              : "Which day have they come for?"}
          </h2>

          <div className="space-y-3">
            {desk.due.map((e) => (
              <EventCard
                key={e.eventId}
                event={e}
                chosen={e.eventId === eventId}
                selected={selected}
                onChoose={() => chooseEvent(e.eventId)}
                onToggle={toggle}
              />
            ))}
          </div>
        </section>
      )}

      <Extras
        lines={extras}
        onAdd={(line) => {
          setError(null);
          setExtras((current) =>
            // Adding the same thing twice bumps the count rather than making a
            // second row somebody has to notice and reconcile.
            current.some((l) => l.itemId === line.itemId)
              ? current.map((l) =>
                  l.itemId === line.itemId
                    ? { ...l, qty: Math.min(l.qty + 1, l.available) }
                    : l,
                )
              : [...current, line],
          );
        }}
        onQty={(itemId, qty) =>
          setExtras((current) =>
            current.map((l) => (l.itemId === itemId ? { ...l, qty } : l)),
          )
        }
        onRemove={(itemId) => setExtras((current) => current.filter((l) => l.itemId !== itemId))}
      />

      {basket.length > 0 && (
        <Card tone="brand" padding="sm">
          <p className="text-sm font-semibold text-brand">
            Handing over {totalUnits} unit{totalUnits === 1 ? "" : "s"}
          </p>
          <p className="mt-0.5 text-sm text-ink-soft">Back by {formatDay(returnDate)}</p>
        </Card>
      )}

      {error && <Notice>{error}</Notice>}

      <Button
        size="lg"
        block
        onClick={confirm}
        // A visible blocking error disables the primary action: a live button
        // invites a click that will fail.
        disabled={pending || basket.length === 0 || !phoneOk || error !== null}
      >
        {pending
          ? "Confirming…"
          : !phoneOk
            ? "A contact number is needed first"
            : "Confirm and fetch"}
      </Button>
    </div>
  );
}

function keysFor(event: DueForEvent): string[] {
  return [
    ...event.boxes.map((b) => boxKey(b.boxId)),
    ...event.costumes.map((c) => costumeKey(c.itemId)),
  ];
}

function EventCard({
  event,
  chosen,
  selected,
  onChoose,
  onToggle,
}: {
  event: DueForEvent;
  chosen: boolean;
  selected: ReadonlySet<string>;
  onChoose: () => void;
  onToggle: (key: string) => void;
}) {
  const count = event.boxes.length + event.costumes.length;

  return (
    <Card padding="sm" tone={chosen ? "brand" : "plain"} className={chosen ? "border-brand" : ""}>
      <button
        type="button"
        onClick={onChoose}
        aria-pressed={chosen}
        className="flex w-full items-start gap-3 text-left"
      >
        <Tick on={chosen} round />
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold text-ink">{event.eventName}</span>
          <span className="mt-0.5 block text-sm text-ink-soft">
            {count} thing{count === 1 ? "" : "s"} · back by {formatDay(event.date)}
          </span>
        </span>
      </button>

      {chosen && (
        <div className="mt-3 space-y-2 border-t border-line pt-3">
          <p className="text-sm text-ink-soft">
            Untick anything they are not taking now, or tap the day again to clear it.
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
                  <summary className="cursor-pointer py-1 text-sm text-ink-faint">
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
                          ×{line.qty}
                          {/* What was counted is what goes out. The plan stays
                              visible so nobody has to wonder why it is 6 and
                              the spreadsheet said 8. */}
                          {line.shortfall > 0 && (
                            <span className="text-ink-faint">
                              {" "}
                              · planned {line.plannedQty}, {line.shortfall} short
                            </span>
                          )}
                          {line.available < line.qty && (
                            <span className="text-warn"> · only {line.available} left</span>
                          )}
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
              key={costume.allocationId}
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
}

/** Anything not allocated. Never restricted — somebody always needs a spare. */
function Extras({
  lines,
  onAdd,
  onQty,
  onRemove,
}: {
  lines: BasketLine[];
  onAdd: (line: BasketLine) => void;
  onQty: (itemId: string, qty: number) => void;
  onRemove: (itemId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ExtraItem[]>([]);
  const [pending, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * Debounced, and with a two-character floor.
   *
   * This fired straight out of `onChange`, so typing "dupatta" was seven server
   * actions — and each one is an `ILIKE` across the catalogue PLUS
   * `quantitiesForItems`, which aggregates `CheckoutLine ⋈ CheckoutTransaction`.
   * On a database billed by compute-time that is the most expensive keystroke
   * in the app.
   *
   * 250 ms is below the point a volunteer notices a wait and above the gap
   * between keystrokes, so a whole word costs one query. `searchPeople` already
   * enforced the same two-character floor; this never did, so a single letter
   * scanned the catalogue for nothing.
   */
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const search = (value: string) => {
    setQuery(value);
    if (timer.current) clearTimeout(timer.current);

    const trimmed = value.trim();
    if (trimmed.length < 2) {
      setResults([]);
      return;
    }

    timer.current = setTimeout(() => {
      startTransition(async () => {
        const result = await searchExtrasAction(trimmed);
        if (result.ok) setResults(result.data);
      });
    }, 250);
  };

  return (
    <section>
      {lines.length > 0 && (
        <ul className="mb-2 space-y-1.5">
          {lines.map((line) => (
            <li
              key={line.itemId}
              className="flex items-center justify-between gap-3 rounded-control border border-line bg-surface px-3 py-2"
            >
              <span className="min-w-0 flex-1">
                <span className="tabular font-mono text-sm font-semibold text-brand">
                  {line.code}
                </span>{" "}
                <span className="text-sm text-ink">{line.name}</span>
                <PlaceLabel
                  boxes={[]}
                  bags={line.bags}
                  warnWhenNowhere={false}
                  className="block"
                />
              </span>

              <Stepper
                value={line.qty}
                max={line.available}
                onChange={(qty) => onQty(line.itemId, qty)}
              />

              <button
                type="button"
                onClick={() => onRemove(line.itemId)}
                className="min-h-11 shrink-0 px-2 text-sm font-medium text-danger"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      {!open ? (
        <button
          type="button"
          onClick={() => {
            setOpen(true);
            search("");
          }}
          className="min-h-11 text-sm font-medium text-brand"
        >
          + Add something else
        </button>
      ) : (
        <Card padding="sm">
          <input
            value={query}
            onChange={(event) => search(event.target.value)}
            placeholder="Search code or name"
            aria-label="Search the catalogue"
            className="min-h-12 w-full rounded-control border border-line bg-surface px-3.5 text-base text-ink"
          />
          <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto">
            {results.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  disabled={item.available < 1}
                  onClick={() =>
                    onAdd({
                      itemId: item.id,
                      code: item.code,
                      name: item.name,
                      qty: 1,
                      boxId: null,
                      boxLabel: null,
                      bags: item.bags,
                      extra: true,
                      available: item.available,
                    })
                  }
                  className="flex w-full items-center justify-between gap-3 rounded-control px-2 py-2 text-left disabled:opacity-50"
                >
                  <span className="min-w-0">
                    <span className="tabular font-mono text-sm font-semibold text-brand">
                      {item.code}
                    </span>{" "}
                    <span className="text-sm text-ink">{item.name}</span>
                    <PlaceLabel
                      boxes={[]}
                      bags={item.bags}
                      warnWhenNowhere={false}
                      className="block"
                    />
                  </span>
                  <span className="tabular shrink-0 text-sm text-ink-soft">
                    {item.available} left
                  </span>
                </button>
              </li>
            ))}
            {!pending && results.length === 0 && (
              <li className="px-2 py-2 text-sm text-ink-faint">Nothing matches that.</li>
            )}
          </ul>
        </Card>
      )}
    </section>
  );
}

/**
 * How many of an extra.
 *
 * Plus and minus rather than a text field: somebody wants three garlands, not
 * to open a keypad and type. Capped at what is on the shelf, because a plan
 * reserves nothing and a quantity that cannot succeed should not be reachable.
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
    <span className="flex shrink-0 items-center gap-1">
      <button
        type="button"
        onClick={() => onChange(Math.max(1, value - 1))}
        disabled={value <= 1}
        aria-label="One fewer"
        className="flex h-11 w-11 items-center justify-center rounded-control border border-line text-lg font-semibold text-ink disabled:opacity-40"
      >
        −
      </button>
      <span className="tabular w-8 text-center text-base font-semibold text-ink" aria-live="polite">
        {value}
      </span>
      <button
        type="button"
        onClick={() => onChange(Math.min(max, value + 1))}
        disabled={value >= max}
        aria-label="One more"
        className="flex h-11 w-11 items-center justify-center rounded-control border border-line text-lg font-semibold text-ink disabled:opacity-40"
      >
        +
      </button>
    </span>
  );
}

function Row({
  on,
  onToggle,
  title,
  detail,
  children,
}: {
  on: boolean;
  onToggle: () => void;
  title: string;
  detail: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={`rounded-control border p-3 ${on ? "border-brand/40" : "border-line"} bg-surface`}>
      <button type="button" onClick={onToggle} aria-pressed={on} className="flex w-full items-start gap-3 text-left">
        <Tick on={on} />
        <span className="min-w-0 flex-1">
          <span className={`block text-base font-semibold ${on ? "text-ink" : "text-ink-soft"}`}>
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

export { cancelCollectionAction };
