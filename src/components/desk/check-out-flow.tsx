"use client";

import { useEffect, useMemo, useState, useTransition } from "react";

import {
  confirmCheckoutAction,
  lookupEntitlementsAction,
  lookupSidAction,
  openCheckoutAction,
} from "@/app/(app)/desk/check-out/actions";
import type { BasketLine } from "@/components/desk/item-step";
import { ItemStep } from "@/components/desk/item-step";
import { CollectionSummary } from "@/components/desk/collection-summary";
import {
  EntitlementsPanel,
  boxKey,
  costumeKey,
  keysForEvent,
} from "@/components/desk/entitlements-panel";
import { PersonStep } from "@/components/desk/person-step";
import { PickList } from "@/components/desk/pick-list";
import { addDays } from "@/lib/dates";
import type { PickList as PickListData } from "@/lib/services/checkout";
import type { Entitlements } from "@/lib/services/entitlements";
import type { PersonSummary } from "@/lib/services/people";

type Step = "sid" | "person" | "items" | "review";

/**
 * Check-out, end to end (docs/06-flow-check-out.md).
 *
 * `today` is passed in from the SERVER and never derived here — a phone set to
 * another timezone must not produce a different default return date from the
 * desk next to it.
 */
export function CheckOutFlow({ today }: { today: string }) {
  const [step, setStep] = useState<Step>("sid");
  const [sid, setSid] = useState("");
  const [person, setPerson] = useState<PersonSummary | null>(null);
  const [basket, setBasket] = useState<BasketLine[]>([]);
  const [returnDate, setReturnDate] = useState(today);
  const [pickList, setPickList] = useState<PickListData | null>(null);
  /** What this person is due across every event — boxes and costumes. */
  const [due, setDue] = useState<Entitlements | null>(null);
  /** Which day they have come for. Nobody collects two events in one visit. */
  const [eventId, setEventId] = useState<string | null>(null);
  /** Which boxes and costumes they are taking NOW — they may not take it all. */
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  /**
   * Generated when the form OPENS, not at submit (NFR-06). Minting it at submit
   * would produce a fresh id on every retry and defeat idempotency entirely —
   * which is the whole point on tent wifi.
   */
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());

  useEffect(() => {
    setReturnDate(today);
  }, [today]);

  const reset = () => {
    setStep("sid");
    setSid("");
    setPerson(null);
    setBasket([]);
    setReturnDate(today);
    setPickList(null);
    setDue(null);
    setEventId(null);
    setSelected(new Set());
    setError(null);
    setRequestId(crypto.randomUUID());
  };

  const lookup = () =>
    startTransition(async () => {
      setError(null);
      const result = await lookupSidAction(sid);
      if (!result.ok) {
        setError(result.message);
        setPerson(null);
        return;
      }
      setPerson(result.data);

      /**
       * An unfinished check-out for this person takes priority over everything
       * else. It is already holding their box, so starting a second one would
       * offer them nothing and leave the first stuck. Drop straight into it.
       */
      const open = await openCheckoutAction(result.data.id);
      if (open.ok && open.data) {
        setPickList(open.data);
        setStep("person");
        return;
      }

      /**
       * What this person is due, fetched on the ordinary path. There is no
       * mode to enter and no event to choose up front — a volunteer under
       * queue pressure must not have to remember either.
       *
       * A failure here is never fatal: the desk falls through to an ordinary
       * check-out rather than stopping.
       */
      const entitlements = await lookupEntitlementsAction(sid);
      const data = entitlements.ok ? entitlements.data : null;
      setDue(data);

      // One event means there is nothing to choose between — pick it and fill
      // the basket. More than one is a real question and stays unanswered.
      if (data && data.events.length === 1) selectEvent(data, data.events[0]!.eventId);
      else setEventId(null);

      setStep("person");
    });

  /**
   * The basket is derived from what is ticked, never edited in parallel with
   * it. Two places holding the same decision is how they end up disagreeing.
   *
   * Quantities are capped at what is actually on the shelf: a plan reserves
   * nothing, so it can outrun stock, and prefilling a doomed quantity lights up
   * a submit button that cannot succeed. The server re-checks under a lock.
   */
  function rebuild(data: Entitlements, id: string | null, keys: ReadonlySet<string>) {
    const event = id === null ? null : (data.events.find((e) => e.eventId === id) ?? null);

    /**
     * Anything the volunteer added by hand survives a re-tick. Only lines an
     * ALLOCATION could have contributed are rebuilt — otherwise going back to
     * untick a box would silently throw away the extra dupatta somebody asked
     * for two screens ago.
     *
     * Every event is cleared, not just the chosen one. Switching from Procession Day to
     * Parade Day has to leave Procession Day's props behind: only one day is ever collected
     * in a visit, and clearing only the day being switched TO would quietly
     * hand over both.
     */
    const owned = new Set<string>(
      data.events.flatMap((e) => [
        ...e.boxes.flatMap((b) => b.lines.map((l) => l.itemId)),
        ...e.costumes.map((c) => c.itemId),
      ]),
    );
    const lines: BasketLine[] = basket.filter((line) => !owned.has(line.item.id));
    const push = (
      itemId: string,
      code: string,
      name: string,
      want: number,
      available: number,
      where: string[],
      box?: { id: string; label: string },
    ) => {
      const qty = Math.min(want, available);
      if (qty <= 0) return;
      lines.push({
        boxId: box?.id ?? null,
        boxLabel: box?.label ?? null,
        item: {
          id: itemId,
          code,
          name,
          category: null,
          available,
          onLoan: 0,
          rack: null,
          rowLetter: null,
          box: null,
          where,
        },
        qty,
      });
    };

    for (const box of event?.boxes ?? []) {
      if (!keys.has(boxKey(box.boxId))) continue;
      for (const line of box.lines) {
        push(
          line.itemId,
          line.code,
          line.name,
          line.plannedQty,
          line.available,
          [`Box ${box.label}`],
          { id: box.boxId, label: box.label },
        );
      }
    }
    for (const costume of event?.costumes ?? []) {
      if (!keys.has(costumeKey(costume.itemId))) continue;
      push(
        costume.itemId,
        costume.code,
        costume.name,
        1,
        costume.available,
        costume.bags.map((label) => `Bag ${label}`),
      );
    }
    setBasket(lines);
  }

  /**
   * Choosing the day ticks everything in it — taking the lot is the norm.
   *
   * Tapping the chosen day AGAIN clears it, along with every box and costume
   * inside. Picking the wrong day is the easy mistake to make at speed, and the
   * way out of it has to be the same control that caused it; otherwise the only
   * escape is starting the whole person again. Extras somebody typed in survive,
   * because those were never part of the day.
   */
  function selectEvent(data: Entitlements, id: string) {
    const event = data.events.find((e) => e.eventId === id);
    if (!event) return;

    if (id === eventId) {
      const cleared = new Set<string>();
      setEventId(null);
      setSelected(cleared);
      setReturnDate(today);
      rebuild(data, null, cleared);
      return;
    }

    const keys = new Set(keysForEvent(event));
    setEventId(id);
    setSelected(keys);
    setReturnDate(event.date);
    rebuild(data, id, keys);
  }

  function toggle(data: Entitlements, id: string, key: string) {
    const keys = new Set(selected);
    if (keys.has(key)) keys.delete(key);
    else keys.add(key);
    setSelected(keys);
    rebuild(data, id, keys);
  }

  /**
   * Re-read what is still due, and reconcile the ticks with it.
   *
   * Two desks serve one queue, so a screen opened a minute ago can be offering
   * a box somebody else has already handed over. The server refuses that — but
   * a refusal alone leaves the dead row sitting there, and the volunteer presses
   * the same doomed button again. Re-reading turns the refusal into a screen
   * that has repaired itself: whatever went is gone, whatever is left is real,
   * and the ticks carry over so nobody re-enters a decision they already made.
   *
   * Hand-added extras live in the basket, not in `due`, so `rebuild` keeps them.
   */
  const refresh = async () => {
    const fresh = await lookupEntitlementsAction(sid);
    if (!fresh.ok) return;
    const data = fresh.data;
    setDue(data);

    if (!data) return;
    const stillThere = data.events.find((e) => e.eventId === eventId);
    if (!stillThere) {
      // Their whole day has been collected. Anything in the basket now is an
      // extra somebody typed in, and that survives.
      setEventId(null);
      setSelected(new Set());
      return;
    }

    const live = new Set(keysForEvent(stillThere));
    const kept = new Set([...selected].filter((key) => live.has(key)));
    setSelected(kept);
    rebuild(data, stillThere.eventId, kept);
  };

  const confirm = () =>
    startTransition(async () => {
      if (!person) return;
      setError(null);
      /**
       * Which boxes and costumes this hand-over settles. Sending them is what
       * makes the collection stick — the server marks them collected in the
       * same transaction, and they never appear on this screen again.
       */
      const event = due?.events.find((e) => e.eventId === eventId) ?? null;
      const result = await confirmCheckoutAction({
        requestId,
        personId: person.id,
        groupId: null,
        eventId,
        boxIds: (event?.boxes ?? [])
          .filter((b) => selected.has(boxKey(b.boxId)))
          .map((b) => b.boxId),
        costumeAllocationIds: (event?.costumes ?? [])
          .filter((c) => selected.has(costumeKey(c.itemId)))
          .map((c) => c.allocationId),
        lines: basket.map((line) => ({
          itemId: line.item.id,
          qty: line.qty,
          boxId: line.boxId ?? null,
          expectedReturnDate: returnDate,
        })),
      });
      if (!result.ok) {
        setError(result.message);
        // The commonest reason to land here is that the world moved: re-read
        // so the next attempt is made against what is actually true.
        await refresh();
        return;
      }
      setPickList(result.data);
    });

  const totalUnits = useMemo(
    () => basket.reduce((sum, line) => sum + line.qty, 0),
    [basket],
  );

  if (pickList) {
    return <PickList pickList={pickList} onDone={reset} />;
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 md:px-6 md:py-8">
      <h1 className="mb-1 text-2xl font-semibold tracking-tight text-ink">Check out</h1>
      <p className="mb-6 text-sm text-ink-soft">
        {step === "sid" && "Ask for their SID."}
        {step === "person" && "Check this is the right person."}
        {step === "items" && "What are they collecting?"}
        {step === "review" && "Read this back before confirming."}
      </p>

      {step === "sid" && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            lookup();
          }}
          className="space-y-4"
        >
          <label className="block">
            <span className="block text-sm font-medium text-ink">SID</span>
            <input
              value={sid}
              onChange={(event) => setSid(event.target.value)}
              inputMode="numeric"
              autoFocus
              autoComplete="off"
              placeholder="e.g. 1001"
              className="tabular mt-1 min-h-16 w-full rounded-control border border-line bg-surface px-4 text-2xl font-semibold text-ink placeholder:text-base placeholder:font-normal placeholder:text-ink-faint"
            />
          </label>

          {error && (
            <div
              role="alert"
              className="rounded-card border border-danger/30 bg-danger-soft p-4"
            >
              <p className="text-sm font-semibold text-danger">{error}</p>
              <p className="mt-1 text-sm text-ink-soft">
                They cannot collect without an ID, and you cannot make one here.
                An admin or the owner can issue a temporary ID — fetch one of
                them rather than sending the person away.
              </p>
            </div>
          )}

          <button
            type="submit"
            disabled={pending || sid.trim() === ""}
            className="min-h-14 w-full rounded-control bg-brand px-5 text-base font-semibold text-white disabled:opacity-50"
          >
            {pending ? "Looking up…" : "Look up"}
          </button>
        </form>
      )}

      {step === "person" && person && (
        <PersonStep
          person={person}
          onConfirm={() => setStep("items")}
          onBack={reset}
        >
          {due && (
            <EntitlementsPanel
              data={due}
              selectedEventId={eventId}
              selected={selected}
              onSelectEvent={(id) => selectEvent(due, id)}
              onToggle={(key) => eventId && toggle(due, eventId, key)}
            />
          )}
        </PersonStep>
      )}


      {step === "items" && due && eventId && (
        <div className="mb-4">
          <CollectionSummary
            event={due.events.find((e) => e.eventId === eventId)!}
            selected={selected}
          />
        </div>
      )}

      {step === "items" && (
        <ItemStep
          personId={person?.id}
          basket={basket}
          onChange={setBasket}
          onNext={() => setStep("review")}
          onBack={() => setStep("person")}
        />
      )}

      {step === "review" && person && (
        <div className="space-y-4">
          <section className="rounded-card border border-line bg-surface p-5">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
              Collecting
            </h2>
            <p className="mt-1 text-lg font-semibold text-ink">{person.fullName}</p>
            <p className="tabular text-sm text-ink-soft">SID {person.sid}</p>

            <ul className="mt-4 space-y-2 border-t border-line pt-4">
              {basket.map((line) => (
                <li key={line.item.id} className="flex justify-between gap-3 text-sm">
                  <span className="min-w-0 text-ink">
                    <span className="tabular font-mono font-semibold text-brand">
                      {line.item.code}
                    </span>{" "}
                    {line.item.name}
                    {/* Carried all the way to the last screen before handover —
                        this is the only thing that says where to go and get it. */}
                    {line.item.where.length > 0 && (
                      <span className="mt-0.5 block font-medium text-ink-soft">
                        {line.item.where.join(" · ")}
                      </span>
                    )}
                  </span>
                  <span className="tabular shrink-0 font-semibold text-ink">
                    ×{line.qty}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-3 border-t border-line pt-3 text-sm text-ink-soft">
              {totalUnits} unit{totalUnits === 1 ? "" : "s"} across {basket.length}{" "}
              item{basket.length === 1 ? "" : "s"}
            </p>
          </section>

          <section className="rounded-card border border-line bg-surface p-5">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
              Expected back
            </h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {[
                { label: "Today", value: today },
                { label: "Tomorrow", value: addDays(today, 1) },
                { label: "In 3 days", value: addDays(today, 3) },
              ].map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setReturnDate(option.value)}
                  className={`min-h-11 rounded-control border px-4 text-sm font-medium ${
                    returnDate === option.value
                      ? "border-brand bg-brand-soft text-brand"
                      : "border-line bg-surface text-ink-soft"
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>
            <input
              type="date"
              value={returnDate}
              min={today}
              onChange={(event) => {
                setReturnDate(event.target.value);
                setError(null);
              }}
              aria-label="Expected return date"
              className="mt-3 min-h-12 w-full rounded-control border border-line bg-surface px-3.5 text-base text-ink"
            />
          </section>

          {error && (
            <div
              role="alert"
              className="rounded-card border border-danger/30 bg-danger-soft p-4 text-sm font-medium text-danger"
            >
              {error}
            </div>
          )}

          <div className="flex gap-3">
            <button
              type="button"
              onClick={confirm}
              disabled={pending || error !== null}
              className="min-h-14 flex-1 rounded-control bg-brand px-5 text-base font-semibold text-white disabled:opacity-60"
            >
              {pending ? "Confirming…" : "Confirm check-out"}
            </button>
            <button
              type="button"
              onClick={() => setStep("items")}
              className="min-h-14 rounded-control border border-line px-4 text-base font-medium text-ink-soft"
            >
              Back
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
