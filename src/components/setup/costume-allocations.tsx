"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import {
  allocateCostumeAction,
  changeCostumeAllocationAction,
  removeCostumeAllocationAction,
} from "@/app/(app)/setup/allocation-actions";
import { PhoneNumber } from "@/components/phone-number";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import type { CostumeRow } from "@/lib/services/costumes";

/**
 * Costume allocations, edited in place.
 *
 * There is no detail page here and there should not be: one costume per person
 * per day means a row IS the whole record. The three things anybody does to it
 * — give, change, take away — all fit on the row.
 *
 * "Change" and "give" are the SAME control, deliberately. The slot holds at
 * most one garment, so swapping is one gesture; making an admin delete and then
 * re-add is two chances to leave somebody with nothing on the morning.
 */

export interface CostumeOption {
  code: string;
  name: string;
}

export function CostumeAllocations({
  rows,
  events,
  costumes,
  defaultEventId,
}: {
  rows: CostumeRow[];
  events: Array<{ id: string; name: string }>;
  costumes: CostumeOption[];
  defaultEventId: string;
}) {
  return (
    <div className="space-y-5">
      <Allocate events={events} costumes={costumes} defaultEventId={defaultEventId} />

      {rows.length > 0 && (
        <ul className="space-y-2">
          {rows.map((row) => (
            <Row key={row.allocationId} row={row} costumes={costumes} />
          ))}
        </ul>
      )}
    </div>
  );
}

function Allocate({
  events,
  costumes,
  defaultEventId,
}: {
  events: Array<{ id: string; name: string }>;
  costumes: CostumeOption[];
  defaultEventId: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [eventId, setEventId] = useState(defaultEventId || events[0]?.id || "");
  const [sid, setSid] = useState("");
  const [itemCode, setItemCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    setError(null);
    setDone(null);
    startTransition(async () => {
      const result = await allocateCostumeAction({ eventId, sid: sid.trim(), itemCode });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setDone(
        result.data.changed
          ? `${itemCode} is now SID ${sid.trim()}'s.`
          : `SID ${sid.trim()} already had ${itemCode}. Nothing changed.`,
      );
      // Cleared so the next person can be typed straight in — the common case
      // is a run of these, not one.
      setSid("");
      router.refresh();
    });
  }

  if (!open) {
    return (
      <Button variant="secondary" size="md" block onClick={() => setOpen(true)}>
        Allocate a costume
      </Button>
    );
  }

  const ready = eventId !== "" && sid.trim() !== "" && itemCode !== "";

  return (
    <div className="space-y-3 rounded-card border border-line bg-surface p-4">
      <h2 className="text-base font-semibold text-ink">Allocate a costume</h2>

      <label className="block">
        <span className="mb-1 block text-sm font-medium text-ink-soft">Day</span>
        <Select value={eventId} onChange={(e) => setEventId(e.target.value)}>
          {events.map((event) => (
            <option key={event.id} value={event.id}>
              {event.name}
            </option>
          ))}
        </Select>
      </label>

      <label className="block">
        <span className="mb-1 block text-sm font-medium text-ink-soft">SID</span>
        <Input
          value={sid}
          onChange={(e) => {
            setSid(e.target.value);
            setError(null);
          }}
          inputMode="numeric"
          placeholder="99026"
          className="tabular"
        />
      </label>

      <label className="block">
        <span className="mb-1 block text-sm font-medium text-ink-soft">Costume</span>
        <Select
          value={itemCode}
          onChange={(e) => {
            setItemCode(e.target.value);
            setError(null);
          }}
        >
          <option value="">Choose a costume…</option>
          {costumes.map((costume) => (
            <option key={costume.code} value={costume.code}>
              {costume.code} · {costume.name}
            </option>
          ))}
        </Select>
      </label>

      {error && <Notice tone="danger">{error}</Notice>}
      {done && (
        <Notice tone="ok" role={undefined}>
          {done}
        </Notice>
      )}

      <div className="flex gap-2">
        <Button size="md" disabled={!ready || pending || error !== null} onClick={submit}>
          {pending ? "Saving…" : "Allocate"}
        </Button>
        <Button variant="outline" size="md" disabled={pending} onClick={() => setOpen(false)}>
          Done
        </Button>
      </div>

      <p className="text-sm text-ink-faint">
        This ADDS a piece. Somebody in an outfit holds the costume and its
        jewellery separately, so giving them a second one does not replace the
        first — use Change on a row to swap that particular piece.
      </p>
    </div>
  );
}

function Row({ row, costumes }: { row: CostumeRow; costumes: CostumeOption[] }) {
  const router = useRouter();
  const [changing, setChanging] = useState(false);
  const [choice, setChoice] = useState(row.code);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function change() {
    setError(null);
    startTransition(async () => {
      // Names the ALLOCATION, not the person: they may hold several pieces
      // for this day and only this one is being swapped.
      const result = await changeCostumeAllocationAction(row.allocationId, choice);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setChanging(false);
      router.refresh();
    });
  }

  function remove() {
    setError(null);
    startTransition(async () => {
      const result = await removeCostumeAllocationAction(row.allocationId);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      router.refresh();
    });
  }

  return (
    <li className="rounded-card border border-line bg-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-base font-semibold text-ink">{row.personName}</p>
          <p className="tabular text-sm text-ink-soft">
            SID {row.sid} · {row.eventName}
          </p>
          <p className="mt-1 text-base text-ink">
            <span className="tabular font-mono text-sm text-ink-faint">{row.code}</span>{" "}
            {row.name}
          </p>
          {/* The bag says WHERE it is. It owns nothing and is never handed over. */}
          <p className="text-sm text-ink-faint">
            {row.bags.length === 0
              ? "Not in a bag — nobody can be told where to find it"
              : `In ${row.bags.join(" or ")}`}
          </p>

          {/* Only worth showing for somebody who has NOT come for it. Once it
              is collected there is nothing to chase, and a number on every row
              is a number read by everybody for no reason. */}
          {!row.isCollected && <PhoneNumber phone={row.phone} className="mt-1" />}
        </div>

        {row.isCollected && (
          <span className="shrink-0 text-sm font-semibold text-ink-faint">Collected</span>
        )}
      </div>

      {error && (
        <div className="mt-2">
          <Notice tone="danger">{error}</Notice>
        </div>
      )}

      {row.isCollected ? (
        <p className="mt-2 text-sm text-ink-soft">
          They are wearing it. The correction is a return, not an edit.
        </p>
      ) : changing ? (
        <div className="mt-3 space-y-2">
          <Select value={choice} onChange={(e) => setChoice(e.target.value)}>
            {costumes.map((costume) => (
              <option key={costume.code} value={costume.code}>
                {costume.code} · {costume.name}
              </option>
            ))}
          </Select>
          <div className="flex gap-2">
            <Button size="sm" disabled={pending || choice === row.code} onClick={change}>
              {pending ? "Saving…" : "Change to this"}
            </Button>
            <Button variant="outline" size="sm" disabled={pending} onClick={() => setChanging(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex gap-2">
          <Button variant="secondary" size="sm" onClick={() => setChanging(true)}>
            Change
          </Button>
          <Button variant="ghostDanger" size="sm" disabled={pending} onClick={remove}>
            {pending ? "Removing…" : "Remove"}
          </Button>
        </div>
      )}
    </li>
  );
}
