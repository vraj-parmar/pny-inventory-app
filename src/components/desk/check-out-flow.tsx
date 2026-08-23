"use client";

import { useEffect, useMemo, useState, useTransition } from "react";

import type { GroupPrefill } from "@/app/(app)/desk/check-out/actions";
import {
  confirmCheckoutAction,
  findGroupAction,
  lookupEntitlementsAction,
  lookupSidAction,
} from "@/app/(app)/desk/check-out/actions";
import type { BasketLine } from "@/components/desk/item-step";
import { ItemStep } from "@/components/desk/item-step";
import { EntitlementsPanel } from "@/components/desk/entitlements-panel";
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
  /** Set when the SID turns out to lead a group. Null is the common case. */
  const [group, setGroup] = useState<GroupPrefill | null>(null);
  /** What this person is due across every event — boxes and costumes. */
  const [due, setDue] = useState<Entitlements | null>(null);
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
    setGroup(null);
    setDue(null);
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
       * Group detection happens HERE, on the ordinary path — entering a lead's
       * SID diverts automatically, so there is no PNY mode to remember (FR-72).
       * A failure to look it up is not fatal: the desk falls through to an
       * ordinary check-out rather than stopping.
       */
      const entitlements = await lookupEntitlementsAction(sid);
      setDue(entitlements.ok ? entitlements.data : null);

      const found = await findGroupAction(sid);
      if (found.ok && found.data && found.data.lines.length > 0) {
        setGroup(found.data);
        setBasket(found.data.lines.map((line) => ({ item: line.item, qty: line.qty })));
      } else {
        setGroup(null);
      }

      setStep("person");
    });

  const confirm = () =>
    startTransition(async () => {
      if (!person) return;
      setError(null);
      const result = await confirmCheckoutAction({
        requestId,
        personId: person.id,
        groupId: group?.id ?? null,
        lines: basket.map((line) => ({
          itemId: line.item.id,
          qty: line.qty,
          expectedReturnDate: returnDate,
        })),
      });
      if (!result.ok) {
        setError(result.message);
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

      {group && step !== "sid" && <GroupNotice group={group} />}

      {step === "person" && person && (
        <PersonStep
          person={person}
          onConfirm={() => setStep("items")}
          onBack={reset}
        />
      )}

      {due && step === "person" && (
        <div className="mb-4">
          <EntitlementsPanel data={due} />
        </div>
      )}


      {step === "items" && (
        <ItemStep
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
                  <span className="min-w-0 truncate text-ink">
                    <span className="tabular font-mono font-semibold text-brand">
                      {line.item.code}
                    </span>{" "}
                    {line.item.name}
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

/**
 * What the volunteer needs to know when an SID turned out to lead a group.
 *
 * Three separate facts, deliberately not merged into one line: the plan is
 * already in the basket, some of it may have been capped by real stock, and the
 * group may already be holding things from an earlier collection. Each changes
 * what the volunteer says to the person in front of them.
 */
function GroupNotice({ group }: { group: GroupPrefill }) {
  const alreadyOut = group.lines.filter((line) => line.alreadyOut > 0);

  return (
    <div className="mb-5 space-y-3">
      <section className="rounded-card border border-brand/30 bg-brand-soft p-4">
        <p className="text-sm font-semibold text-brand">
          Group collection · {group.name}
        </p>
        <p className="mt-1 text-sm text-ink">
          Their planned list is already in the basket. Read it back and adjust
          anything that has changed — edits here affect this collection only, not
          the stored plan.
        </p>
        {group.isPacked && (
          <p className="mt-1 text-sm text-ink-soft">This group is marked packed.</p>
        )}
      </section>

      {group.reduced.length > 0 && (
        <section
          role="alert"
          className="rounded-card border border-warn/30 bg-warn-soft p-4"
        >
          <p className="text-sm font-semibold text-warn">
            {group.reduced.length} line{group.reduced.length === 1 ? "" : "s"}{" "}
            reduced to what is on the shelf
          </p>
          <p className="mt-1 text-sm text-ink-soft">
            A plan reserves no stock, so the shelf can fall short by the day.
          </p>
          <ul className="mt-2 space-y-1">
            {group.reduced.map((line) => (
              <li key={line.code} className="text-sm text-ink">
                <span className="tabular font-mono font-semibold">{line.code}</span>{" "}
                — planned {line.plannedQty}, {line.available} available
              </li>
            ))}
          </ul>
        </section>
      )}

      {alreadyOut.length > 0 && (
        <section
          role="alert"
          className="rounded-card border border-warn/30 bg-warn-soft p-4"
        >
          <p className="text-sm font-semibold text-warn">
            This group already has items out
          </p>
          <p className="mt-1 text-sm text-ink-soft">
            From an earlier collection. Check before handing over again.
          </p>
          <ul className="mt-2 space-y-1">
            {alreadyOut.map((line) => (
              <li key={line.item.id} className="text-sm text-ink">
                <span className="tabular font-mono font-semibold">
                  {line.item.code}
                </span>{" "}
                — {line.alreadyOut} still out
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
