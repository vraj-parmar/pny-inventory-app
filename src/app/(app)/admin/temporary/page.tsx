import { redirect } from "next/navigation";

import { EmptyState } from "@/components/states";
import { Chip } from "@/components/status-chip";
import { IssueTemporarySid, RetireTemporary } from "@/components/temporary-person";
import { hasCapability } from "@/lib/capabilities";
import { listTemporaryPeople } from "@/lib/services/people";
import { requireUser } from "@/lib/service";

/**
 * Temporary IDs (FR-11a).
 *
 * Both halves of the exception in one place: issuing one, and the list that
 * makes them reconcilable afterwards. The list is the half that keeps this
 * honest — an override nobody ever reviews is just the hard block removed.
 */

export const metadata = { title: "Temporary IDs · PNY Inventory" };

export default async function TemporaryPeoplePage() {
  const user = await requireUser();
  if (!hasCapability(user, "person.createTemporary")) redirect("/");

  const people = await listTemporaryPeople();
  const active = people.filter((person) => person.isActive);
  const retired = people.filter((person) => !person.isActive);
  const holding = active.filter((person) => person.outstandingItems > 0).length;

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 md:px-6 md:py-8">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">
          Temporary IDs
        </h1>
        <p className="mt-1 text-sm text-ink-soft">
          For somebody who turns up without a member ID. The directory is
          still the authority — this is an exception, and every one is recorded
          with a reason so it can be matched to a real record afterwards.
        </p>
      </header>

      <div className="mb-6">
        <IssueTemporarySid />
      </div>

      {active.length > 0 && (
        <p className="mb-3 text-sm text-ink-soft">
          {active.length} in use
          {holding > 0 && (
            <span className="font-medium text-warn">
              {" "}
              · {holding} still holding something
            </span>
          )}
        </p>
      )}

      {people.length === 0 ? (
        <EmptyState
          title="None issued"
          detail="Nobody has been given a temporary ID. If somebody turns up without a member ID, this is where you issue one."
        />
      ) : (
        <ul className="space-y-2">
          {[...active, ...retired].map((person) => (
            <li
              key={person.id}
              className="rounded-[--radius-card] border border-line bg-surface p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                <div className="min-w-0">
                  <p className="font-medium text-ink">
                    {person.fullName}{" "}
                    <span className="tabular font-mono text-sm text-brand">
                      {person.sid}
                    </span>
                  </p>
                  <p className="mt-0.5 text-sm text-ink-soft">
                    {person.gender === "GENTS" ? "Gents" : "Ladies"}
                    {person.outstandingItems > 0 && (
                      <span className="font-medium text-warn">
                        {" · "}
                        {person.outstandingItems}{" "}
                        {person.outstandingItems === 1 ? "item" : "items"} still out
                      </span>
                    )}
                  </p>
                </div>

                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  <Chip tone="warn">Temporary</Chip>
                  {!person.isActive && <Chip tone="neutral">Retired</Chip>}
                </div>
              </div>

              {person.isActive && (
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  {person.outstandingItems > 0 ? (
                    <p className="text-sm text-ink-faint">
                      Cannot be retired until their items are back.
                    </p>
                  ) : (
                    <RetireTemporary person={person} />
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
