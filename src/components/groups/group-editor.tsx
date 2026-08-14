"use client";

import { useActionState, useState } from "react";
import { useFormStatus } from "react-dom";

import type { FormState } from "@/app/(app)/groups/actions";
import {
  setAllocationAction,
  setGroupPackedAction,
  setLeadAction,
  setPackedAction,
  updateGroupAction,
} from "@/app/(app)/groups/actions";
import { LocationLabel } from "@/components/location-label";
import type { GroupAllocationRow, GroupDetail } from "@/lib/services/groups";

/**
 * Group planning and packing (docs/10-flow-pny-groups.md).
 *
 * Two things this screen must keep straight:
 *
 *  - A plan reserves nothing, so over-allocation is shown as a WARNING beside
 *    the line, never as a refusal to save.
 *  - Once the group has collected, the lead is frozen. The form says why and
 *    what to do instead, because "you can't" without "here's how" is how
 *    people end up editing the database by hand.
 */

const IDLE: FormState = { ok: true };

export interface PickableItem {
  id: string;
  code: string;
  name: string;
  totalQty: number;
}

export function GroupEditor({
  group,
  items,
}: {
  group: GroupDetail;
  items: PickableItem[];
}) {
  const packedLines = group.allocations.filter(
    (line) => line.packedQty !== null && line.packedQty === line.plannedQty,
  ).length;
  const shortLines = group.allocations.filter(
    (line) => (line.packedQty ?? 0) !== line.plannedQty,
  ).length;

  // Already on the list, so the picker does not offer a duplicate.
  const allocated = new Set(group.allocations.map((line) => line.itemId));
  const pickable = items.filter((item) => !allocated.has(item.id));

  return (
    <div className="space-y-6">
      <header>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">
            {group.name}
          </h1>
          <span className="rounded-full border border-line bg-surface-sunken px-2.5 py-0.5 text-xs font-medium text-ink-soft">
            {group.gender === "GENTS" ? "Gents" : "Ladies"}
          </span>
          {group.isPacked && (
            <span className="rounded-full border border-ok/30 bg-ok-soft px-2.5 py-0.5 text-xs font-medium text-ok">
              Packed
            </span>
          )}
        </div>
        <p className="mt-1 text-sm text-ink-soft">
          Led by {group.leadName}{" "}
          <span className="tabular font-mono text-ink-faint">{group.leadSid}</span>
        </p>
        <p className="mt-2 text-sm text-ink-soft">
          {group.itemCount} {group.itemCount === 1 ? "item" : "items"} ·{" "}
          {group.plannedUnits} units planned · {packedLines} of {group.itemCount}{" "}
          lines packed to plan
        </p>
      </header>

      {group.hasCollected && (
        <p className="rounded-[--radius-card] border border-brand/30 bg-brand-soft p-4 text-sm text-ink">
          <strong className="text-brand">This group has collected</strong> and still
          has items out. The loan belongs to {group.leadName} — they are on the
          overdue list for anything not returned, and checking in under their SID
          shows the whole group&rsquo;s items.
        </p>
      )}

      <section>
        <h2 className="mb-2 text-sm font-semibold text-ink">Planned list</h2>
        <p className="mb-3 text-sm text-ink-soft">
          In walking order — rack, then row, then box. Nothing here reserves
          stock.
        </p>

        {group.allocations.length === 0 ? (
          <p className="rounded-[--radius-card] border border-dashed border-line-strong bg-surface px-5 py-8 text-center text-sm text-ink-soft">
            Nothing planned yet. Add the items this group collects.
          </p>
        ) : (
          <ul className="space-y-2">
            {group.allocations.map((line) => (
              <AllocationRow key={line.id} groupId={group.id} line={line} />
            ))}
          </ul>
        )}
      </section>

      {pickable.length > 0 && <AddAllocation groupId={group.id} items={pickable} />}

      <PackToggle
        groupId={group.id}
        isPacked={group.isPacked}
        shortLines={shortLines}
        hasLines={group.allocations.length > 0}
      />

      <LeadForm group={group} />

      <Details group={group} />
    </div>
  );
}

function AllocationRow({
  groupId,
  line,
}: {
  groupId: string;
  line: GroupAllocationRow;
}) {
  const [planState, planAction] = useActionState(setAllocationAction, IDLE);
  const [packState, packAction] = useActionState(setPackedAction, IDLE);
  const [removing, setRemoving] = useState(false);

  const short = line.packedQty !== null && line.packedQty !== line.plannedQty;

  return (
    <li className="rounded-[--radius-card] border border-line bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <p className="font-medium text-ink">
            <span className="tabular font-mono text-sm font-semibold text-brand">
              {line.code}
            </span>{" "}
            {line.name}
          </p>
          <p className="mt-0.5 text-sm text-ink-soft">
            <LocationLabel
              parts={{ rack: line.rack, rowLetter: line.rowLetter, box: line.box }}
            />
          </p>
        </div>
      </div>

      {line.overAllocated && (
        <p className="mt-2 rounded-[--radius-control] border border-warn/30 bg-warn-soft p-2.5 text-sm text-warn">
          {line.plannedEverywhere} planned across all groups, {line.totalQty} in
          stock. Not blocked — but the shelf runs out in arrival order.
        </p>
      )}

      {short && (
        <p className="mt-2 text-sm font-medium text-warn">
          Packed {line.packedQty}, planned {line.plannedQty}.
        </p>
      )}

      <Banner state={planState} />
      <Banner state={packState} />

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <form action={planAction} className="flex items-end gap-2">
          <input type="hidden" name="groupId" value={groupId} />
          <input type="hidden" name="itemId" value={line.itemId} />
          <label className="flex-1">
            <span className="block text-xs font-medium text-ink">Planned</span>
            <input
              name="plannedQty"
              type="number"
              inputMode="numeric"
              min={1}
              defaultValue={line.plannedQty}
              className="mt-1 min-h-11 w-full rounded-[--radius-control] border border-line bg-surface px-3 text-base text-ink"
            />
          </label>
          <SmallSubmit label="Save" />
        </form>

        <form action={packAction} className="flex items-end gap-2">
          <input type="hidden" name="groupId" value={groupId} />
          <input type="hidden" name="itemId" value={line.itemId} />
          <label className="flex-1">
            <span className="block text-xs font-medium text-ink">
              Packed <span className="text-ink-faint">(blank = not yet)</span>
            </span>
            <input
              name="packedQty"
              type="number"
              inputMode="numeric"
              min={0}
              defaultValue={line.packedQty ?? ""}
              className="mt-1 min-h-11 w-full rounded-[--radius-control] border border-line bg-surface px-3 text-base text-ink"
            />
          </label>
          <SmallSubmit label="Save" />
        </form>
      </div>

      {removing ? (
        <form action={planAction} className="mt-3 flex flex-wrap items-center gap-3">
          <input type="hidden" name="groupId" value={groupId} />
          <input type="hidden" name="itemId" value={line.itemId} />
          <input type="hidden" name="plannedQty" value="0" />
          <span className="text-sm text-ink">Remove {line.code} from this group?</span>
          <DangerSubmit label="Remove" />
          <button
            type="button"
            onClick={() => setRemoving(false)}
            className="min-h-11 rounded-[--radius-control] border border-line px-4 text-sm font-medium text-ink-soft"
          >
            Cancel
          </button>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setRemoving(true)}
          className="mt-3 min-h-11 text-sm font-medium text-danger"
        >
          Remove from group
        </button>
      )}
    </li>
  );
}

function AddAllocation({
  groupId,
  items,
}: {
  groupId: string;
  items: PickableItem[];
}) {
  const [state, formAction] = useActionState(setAllocationAction, IDLE);

  return (
    <form
      action={formAction}
      className="rounded-[--radius-card] border border-line bg-surface p-4"
    >
      <h2 className="text-sm font-semibold text-ink">Add an item</h2>
      <input type="hidden" name="groupId" value={groupId} />

      <Banner state={state} />

      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="min-w-48 flex-1">
          <span className="block text-xs font-medium text-ink">Item</span>
          <select
            name="itemId"
            required
            className="mt-1 min-h-11 w-full rounded-[--radius-control] border border-line bg-surface px-3 text-base text-ink"
          >
            {items.map((item) => (
              <option key={item.id} value={item.id}>
                {item.code} — {item.name} ({item.totalQty} in stock)
              </option>
            ))}
          </select>
        </label>

        <label className="w-24">
          <span className="block text-xs font-medium text-ink">Quantity</span>
          <input
            name="plannedQty"
            type="number"
            inputMode="numeric"
            min={1}
            defaultValue={1}
            required
            className="mt-1 min-h-11 w-full rounded-[--radius-control] border border-line bg-surface px-3 text-base text-ink"
          />
        </label>

        <SmallSubmit label="Add" />
      </div>
    </form>
  );
}

function PackToggle({
  groupId,
  isPacked,
  shortLines,
  hasLines,
}: {
  groupId: string;
  isPacked: boolean;
  shortLines: number;
  hasLines: boolean;
}) {
  const [state, formAction] = useActionState(setGroupPackedAction, IDLE);

  return (
    <form
      action={formAction}
      className="rounded-[--radius-card] border border-line bg-surface p-4"
    >
      <input type="hidden" name="groupId" value={groupId} />
      <input type="hidden" name="isPacked" value={String(!isPacked)} />

      <h2 className="text-sm font-semibold text-ink">Packing</h2>
      <p className="mt-1 text-sm text-ink-soft">
        {isPacked
          ? "Marked packed. Reopen it if something needs changing."
          : hasLines
            ? "Mark the whole group packed once the box is filled."
            : "Add items to the list before packing."}
      </p>

      {!isPacked && shortLines > 0 && hasLines && (
        <p className="mt-2 text-sm font-medium text-warn">
          {shortLines} {shortLines === 1 ? "line does" : "lines do"} not match the
          plan. You can still mark it packed — the difference is recorded.
        </p>
      )}

      <Banner state={state} />

      <button
        type="submit"
        disabled={!hasLines && !isPacked}
        className="mt-3 min-h-11 rounded-[--radius-control] border border-line-strong px-4 text-sm font-medium text-ink disabled:opacity-50"
      >
        {isPacked ? "Reopen for packing" : "Mark packed"}
      </button>
    </form>
  );
}

function LeadForm({ group }: { group: GroupDetail }) {
  const [state, formAction] = useActionState(setLeadAction, IDLE);

  if (group.hasCollected) {
    return (
      <section className="rounded-[--radius-card] border border-line bg-surface p-4">
        <h2 className="text-sm font-semibold text-ink">Group lead</h2>
        <p className="mt-1 text-sm text-ink-soft">
          The lead cannot change while the group has items out — the loan is
          theirs, and reassigning it would move someone else&rsquo;s overdue
          obligations onto a person who never stood at the desk.
        </p>
        <p className="mt-2 text-sm text-ink-soft">
          If they are genuinely unavailable, return the items under{" "}
          <span className="tabular font-mono">{group.leadSid}</span> and check them
          out again under the new lead.
        </p>
      </section>
    );
  }

  return (
    <form
      action={formAction}
      className="rounded-[--radius-card] border border-line bg-surface p-4"
    >
      <input type="hidden" name="groupId" value={group.id} />

      <h2 className="text-sm font-semibold text-ink">Group lead</h2>
      <p className="mt-1 text-sm text-ink-soft">
        Freely changeable while the group holds nothing. They must be in the
        directory and in the {group.gender === "GENTS" ? "gents" : "ladies"} list.
      </p>

      <Banner state={state} />

      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="min-w-40 flex-1">
          <span className="block text-xs font-medium text-ink">Lead SID</span>
          <input
            name="leadSid"
            defaultValue={group.leadSid}
            required
            inputMode="numeric"
            maxLength={20}
            className="mt-1 min-h-11 w-full rounded-[--radius-control] border border-line bg-surface px-3 text-base text-ink"
          />
        </label>
        <SmallSubmit label="Change lead" />
      </div>
    </form>
  );
}

function Details({ group }: { group: GroupDetail }) {
  const [state, formAction] = useActionState(updateGroupAction, IDLE);

  return (
    <form
      action={formAction}
      className="rounded-[--radius-card] border border-line bg-surface p-4"
    >
      <input type="hidden" name="id" value={group.id} />

      <h2 className="text-sm font-semibold text-ink">Name and notes</h2>

      <Banner state={state} />

      <div className="mt-3 space-y-3">
        <label className="block">
          <span className="block text-xs font-medium text-ink">Name</span>
          <input
            name="name"
            defaultValue={group.name}
            required
            maxLength={120}
            className="mt-1 min-h-11 w-full rounded-[--radius-control] border border-line bg-surface px-3 text-base text-ink"
          />
        </label>

        <label className="block">
          <span className="block text-xs font-medium text-ink">Notes</span>
          <textarea
            name="notes"
            defaultValue={group.notes ?? ""}
            rows={2}
            maxLength={2000}
            className="mt-1 w-full rounded-[--radius-control] border border-line bg-surface px-3 py-2.5 text-base text-ink"
          />
        </label>

        <SmallSubmit label="Save" />
      </div>
    </form>
  );
}

function Banner({ state }: { state: FormState }) {
  if (!state.message) return null;

  return (
    <p
      role={state.ok ? "status" : "alert"}
      className={`mt-3 rounded-[--radius-control] p-2.5 text-sm ${
        state.ok
          ? "border border-ok/30 bg-ok-soft text-ok"
          : "border border-danger/30 bg-danger-soft text-danger"
      }`}
    >
      {state.message}
    </p>
  );
}

function SmallSubmit({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="min-h-11 shrink-0 rounded-[--radius-control] border border-line-strong px-4 text-sm font-medium text-ink disabled:opacity-50"
    >
      {pending ? "…" : label}
    </button>
  );
}

function DangerSubmit({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="min-h-11 rounded-[--radius-control] bg-danger px-4 text-sm font-medium text-white disabled:opacity-50"
    >
      {pending ? "…" : label}
    </button>
  );
}
