"use client";

import { useState, useTransition } from "react";

import {
  loadLoanAction,
  searchPeopleAction,
  submitCheckinAction,
} from "@/app/(app)/desk/check-in/actions";
import type { LoanView } from "@/app/(app)/desk/check-in/actions";
import { DropOffList } from "@/components/desk/drop-off-list";
import type { ReturnEntry } from "@/components/desk/return-line";
import { ReturnLine } from "@/components/desk/return-line";
import { EmptyState } from "@/components/states";
import type { DropOffList as DropOffData } from "@/lib/services/checkin";
import type { PersonSummary } from "@/lib/services/people";

type Mode = "self" | "onBehalf";

/**
 * Check-in, end to end (docs/07-flow-check-in.md).
 *
 * Two entry points into the same flow: the ordinary case where the holder is
 * standing there, and the on-behalf case where someone else brings the items
 * and the loan owner has to be found first.
 */
export function CheckInFlow() {
  const [mode, setMode] = useState<Mode>("self");
  const [sid, setSid] = useState("");
  const [loan, setLoan] = useState<LoanView | null>(null);
  const [returnedBy, setReturnedBy] = useState<PersonSummary | null>(null);
  const [entries, setEntries] = useState<Map<string, ReturnEntry>>(new Map());
  const [dropOff, setDropOff] = useState<DropOffData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());

  // On-behalf search state.
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<PersonSummary[]>([]);
  const [returnerSid, setReturnerSid] = useState("");

  const reset = () => {
    setMode("self");
    setSid("");
    setLoan(null);
    setReturnedBy(null);
    setEntries(new Map());
    setDropOff(null);
    setError(null);
    setQuery("");
    setMatches([]);
    setReturnerSid("");
    setRequestId(crypto.randomUUID());
  };

  const loadBySid = (value: string) =>
    startTransition(async () => {
      setError(null);
      const result = await loadLoanAction(value);
      if (!result.ok) {
        setError(result.message);
        setLoan(null);
        return;
      }
      setLoan(result.data);
      setEntries(new Map());
    });

  const search = () =>
    startTransition(async () => {
      setError(null);
      const result = await searchPeopleAction(query);
      if (result.ok) setMatches(result.data);
      else setError(result.message);
    });

  const submit = () =>
    startTransition(async () => {
      if (!loan) return;
      setError(null);
      const result = await submitCheckinAction({
        requestId,
        personId: loan.person.id,
        returnedByPersonId: returnedBy?.id ?? null,
        lines: [...entries.values()],
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setDropOff(result.data);
    });

  if (dropOff) return <DropOffList dropOff={dropOff} onDone={reset} />;

  const totalUnits = [...entries.values()].reduce(
    (sum, entry) => sum + entry.qtyGood + entry.qtyDamaged + entry.qtyLost,
    0,
  );
  const overCap = loan
    ? [...entries.values()].some((entry) => {
        const item = loan.items.find((i) => i.itemId === entry.itemId);
        return (
          item !== undefined &&
          entry.qtyGood + entry.qtyDamaged + entry.qtyLost > item.stillOwed
        );
      })
    : false;

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 md:px-6 md:py-8">
      <h1 className="mb-1 text-2xl font-semibold tracking-tight text-ink">Check in</h1>
      <p className="mb-5 text-sm text-ink-soft">
        {loan ? "Enter what is coming back." : "Whose items are these?"}
      </p>

      {!loan && (
        <>
          <div className="mb-5 flex gap-2">
            {(
              [
                ["self", "They are here"],
                ["onBehalf", "Returning for someone else"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => {
                  setMode(value);
                  setError(null);
                }}
                className={`min-h-11 flex-1 rounded-[--radius-control] border px-3 text-sm font-medium ${
                  mode === value
                    ? "border-brand bg-brand-soft text-brand"
                    : "border-line bg-surface text-ink-soft"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === "self" ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                loadBySid(sid);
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
                  placeholder="e.g. 1001"
                  className="tabular mt-1 min-h-16 w-full rounded-[--radius-control] border border-line bg-surface px-4 text-2xl font-semibold text-ink placeholder:text-base placeholder:font-normal placeholder:text-ink-faint"
                />
              </label>
              <button
                type="submit"
                disabled={pending || sid.trim() === ""}
                className="min-h-14 w-full rounded-[--radius-control] bg-brand px-5 text-base font-semibold text-white disabled:opacity-50"
              >
                {pending ? "Looking up…" : "Show what they have out"}
              </button>
            </form>
          ) : (
            <div className="space-y-4">
              <p className="text-sm text-ink-soft">
                Find the person the items belong to. We record who actually
                brought them separately.
              </p>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  search();
                }}
                className="flex gap-2"
              >
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="SID or name"
                  autoFocus
                  className="min-h-12 flex-1 rounded-[--radius-control] border border-line bg-surface px-4 text-base text-ink"
                />
                <button
                  type="submit"
                  disabled={pending || query.trim().length < 2}
                  className="min-h-12 rounded-[--radius-control] bg-brand px-5 text-base font-medium text-white disabled:opacity-50"
                >
                  Search
                </button>
              </form>

              {matches.length > 0 && (
                <ul className="space-y-2">
                  {matches.map((match) => (
                    <li key={match.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSid(match.sid);
                          loadBySid(match.sid);
                        }}
                        className="flex w-full items-center justify-between gap-3 rounded-[--radius-card] border border-line bg-surface p-4 text-left"
                      >
                        <span>
                          <span className="block font-medium text-ink">
                            {match.fullName}
                          </span>
                          <span className="tabular block text-sm text-ink-soft">
                            SID {match.sid}
                          </span>
                        </span>
                        <span className="tabular shrink-0 text-sm text-ink-soft">
                          {match.outstandingItems} out
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mt-4 rounded-[--radius-card] border border-danger/30 bg-danger-soft p-4 text-sm font-semibold text-danger"
            >
              {error}
            </div>
          )}
        </>
      )}

      {loan && (
        <div className="space-y-4">
          <section className="rounded-[--radius-card] border border-line bg-surface p-5">
            <p className="tabular text-sm text-ink-soft">SID {loan.person.sid}</p>
            <h2 className="text-xl font-semibold text-ink">{loan.person.fullName}</h2>

            {mode === "onBehalf" && (
              <div className="mt-3 border-t border-line pt-3">
                <label className="block">
                  <span className="block text-sm font-medium text-ink">
                    Who is handing these in? (their SID)
                  </span>
                  <div className="mt-1 flex gap-2">
                    <input
                      value={returnerSid}
                      onChange={(event) => {
                        setReturnerSid(event.target.value);
                        // Editing the field is the fix, so it clears the block.
                        setError(null);
                        setReturnedBy(null);
                      }}
                      inputMode="numeric"
                      placeholder="SID of the person at the desk"
                      className="tabular min-h-12 flex-1 rounded-[--radius-control] border border-line bg-surface px-3.5 text-base text-ink"
                    />
                    <button
                      type="button"
                      disabled={pending || returnerSid.trim() === ""}
                      onClick={() =>
                        startTransition(async () => {
                          setError(null);
                          const typed = returnerSid.trim();

                          // Someone cannot return on their own behalf. The
                          // service normalises this away, but showing
                          // "Returned by Nikhil Patel" on Nikhil's own loan
                          // reads as a recorded fact when it means nothing.
                          if (typed === loan.person.sid) {
                            setReturnedBy(null);
                            setError(
                              `SID ${typed} is the person the items belong to. If they are here themselves, use "They are here" instead.`,
                            );
                            return;
                          }

                          const result = await searchPeopleAction(typed);
                          const found = result.ok
                            ? result.data.find((p) => p.sid === typed)
                            : undefined;
                          if (found) setReturnedBy(found);
                          else setError("That SID was not found.");
                        })
                      }
                      className="min-h-12 rounded-[--radius-control] border border-line px-4 text-sm font-medium text-ink"
                    >
                      Confirm
                    </button>
                  </div>
                </label>
                {returnedBy && (
                  <p className="mt-2 text-sm font-medium text-ok">
                    Returned by {returnedBy.fullName}
                  </p>
                )}
              </div>
            )}
          </section>

          {loan.items.length === 0 ? (
            <EmptyState
              title="Nothing currently checked out to this SID"
              detail="There is nothing to return. Check the SID, or look under whoever collected the items."
            />
          ) : (
            <ul className="space-y-3">
              {loan.items.map((item) => (
                <ReturnLine
                  key={item.itemId}
                  item={item}
                  entry={entries.get(item.itemId)}
                  onChange={(entry) => {
                    setError(null);
                    setEntries((current) => {
                      const next = new Map(current);
                      if (entry) next.set(item.itemId, entry);
                      else next.delete(item.itemId);
                      return next;
                    });
                  }}
                />
              ))}
            </ul>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-[--radius-card] border border-danger/30 bg-danger-soft p-4 text-sm font-semibold text-danger"
            >
              {error}
            </div>
          )}

          <div className="sticky bottom-20 flex gap-3 md:bottom-4">
            <button
              type="button"
              onClick={submit}
              disabled={pending || totalUnits === 0 || overCap || error !== null}
              className="min-h-14 flex-1 rounded-[--radius-control] bg-brand px-5 text-base font-semibold text-white shadow-lg disabled:opacity-50"
            >
              {pending
                ? "Submitting…"
                : totalUnits === 0
                  ? "Enter what is coming back"
                  : `Take back ${totalUnits} unit${totalUnits === 1 ? "" : "s"}`}
            </button>
            <button
              type="button"
              onClick={reset}
              className="min-h-14 rounded-[--radius-control] border border-line bg-surface px-4 text-base font-medium text-ink-soft"
            >
              Back
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
