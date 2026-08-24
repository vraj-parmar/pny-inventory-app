"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import {
  deleteBoxAction,
  setBoxContentAction,
  updateBoxAction,
} from "@/app/(app)/setup/allocation-actions";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import type { BoxDetail } from "@/lib/services/boxes";

/**
 * Editing one box.
 *
 * Three jobs on one screen because they are one job in the owner's head: whose
 * box this is, what is in it, and — rarely — that it should not exist.
 *
 * Each change saves on its own rather than behind a single Save. Contents are
 * edited a line at a time, and a form that batched them would make "add a
 * kalash" indistinguishable from "rewrite the whole box", which is exactly the
 * confusion the paste already causes.
 *
 * A COLLECTED BOX IS READ-ONLY, and says so instead of showing dead controls.
 */

export interface PropOption {
  id: string;
  code: string;
  name: string;
  totalQty: number;
}

export function EditBox({ box, props }: { box: BoxDetail; props: PropOption[] }) {
  if (box.isCollected) {
    return (
      <div className="space-y-4">
        <Notice tone="info" role={undefined}>
          Box {box.label} was handed over to {box.leadName} and cannot be changed. Rewriting it
          now could not change what they are carrying — it would only make the return wrong. The
          correction is a return.
        </Notice>
        <ReadOnlyContents box={box} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Details box={box} />
      <Contents box={box} props={props} />
      <Danger box={box} />
    </div>
  );
}

function Details({ box }: { box: BoxDetail }) {
  const router = useRouter();
  const [label, setLabel] = useState(box.label);
  const [leadSid, setLeadSid] = useState(box.leadSid);
  const [groupName, setGroupName] = useState(box.groupName ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  const dirty =
    label !== box.label || leadSid !== box.leadSid || groupName !== (box.groupName ?? "");

  function save() {
    setError(null);
    setSaved(false);
    startTransition(async () => {
      const result = await updateBoxAction({
        boxId: box.boxId,
        label: label.trim(),
        leadSid: leadSid.trim(),
        ...(groupName.trim() ? { groupName: groupName.trim() } : {}),
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setSaved(true);
      router.refresh();
    });
  }

  function edit(setter: (value: string) => void) {
    return (value: string) => {
      setter(value);
      // The block lifts the moment the thing that caused it is edited.
      setError(null);
      setSaved(false);
    };
  }

  return (
    <section className="space-y-3">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
        Who this box is for
      </h2>

      <label className="block">
        <span className="mb-1 block text-sm font-medium text-ink-soft">Box number</span>
        <Input
          value={label}
          onChange={(e) => edit(setLabel)(e.target.value)}
          className="tabular"
        />
      </label>

      <label className="block">
        <span className="mb-1 block text-sm font-medium text-ink-soft">Group lead SID</span>
        <Input
          value={leadSid}
          onChange={(e) => edit(setLeadSid)(e.target.value)}
          inputMode="numeric"
          className="tabular"
        />
        <span className="mt-1 block text-sm text-ink-faint">
          Currently {box.leadName}. Changing this moves the box to the new lead&rsquo;s desk.
        </span>
      </label>

      <label className="block">
        <span className="mb-1 block text-sm font-medium text-ink-soft">
          Group name <span className="text-ink-faint">— optional</span>
        </span>
        <Input value={groupName} onChange={(e) => edit(setGroupName)(e.target.value)} />
      </label>

      {error && <Notice tone="danger">{error}</Notice>}
      {saved && !dirty && (
        <Notice tone="ok" role={undefined}>
          Saved.
        </Notice>
      )}

      <Button size="md" disabled={!dirty || pending || error !== null} onClick={save}>
        {pending ? "Saving…" : "Save"}
      </Button>
    </section>
  );
}

function Contents({ box, props }: { box: BoxDetail; props: PropOption[] }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busyItem, setBusyItem] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const [addItemId, setAddItemId] = useState("");
  const [addQty, setAddQty] = useState("1");

  const held = new Set(box.lines.map((l) => l.itemId));
  const available = props.filter((p) => !held.has(p.id));

  function write(itemId: string, plannedQty: number) {
    setError(null);
    setBusyItem(itemId);
    startTransition(async () => {
      const result = await setBoxContentAction({ boxId: box.boxId, itemId, plannedQty });
      setBusyItem(null);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      router.refresh();
    });
  }

  return (
    <section className="space-y-3">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
        What is in it
      </h2>

      {box.isPacked && (
        <Notice tone="warn" role={undefined}>
          This box is packed. Changing what it should hold puts it back in the packing queue,
          because the count was taken against the old plan.
        </Notice>
      )}

      {box.lines.length === 0 ? (
        <p className="rounded-card border border-dashed border-line p-4 text-sm text-ink-soft">
          Nothing in it yet. Add the props below.
        </p>
      ) : (
        <ul className="space-y-2">
          {box.lines.map((line) => (
            <ContentRow
              key={line.boxItemId}
              line={line}
              busy={busyItem === line.itemId}
              onSet={(qty) => write(line.itemId, qty)}
            />
          ))}
        </ul>
      )}

      {error && <Notice tone="danger">{error}</Notice>}

      <div className="space-y-2 rounded-card border border-line bg-surface p-4">
        <h3 className="text-sm font-semibold text-ink">Add a prop</h3>
        {available.length === 0 ? (
          <p className="text-sm text-ink-soft">
            Every prop in the catalogue is already in this box.
          </p>
        ) : (
          <>
            <Select value={addItemId} onChange={(e) => setAddItemId(e.target.value)}>
              <option value="">Choose a prop…</option>
              {available.map((prop) => (
                <option key={prop.id} value={prop.id}>
                  {prop.code} · {prop.name}
                </option>
              ))}
            </Select>
            <div className="flex gap-2">
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                value={addQty}
                onChange={(e) => setAddQty(e.target.value)}
                aria-label="How many"
                className="tabular w-24"
              />
              <Button
                size="md"
                disabled={addItemId === "" || Number(addQty) < 1 || busyItem !== null}
                onClick={() => {
                  write(addItemId, Number(addQty));
                  setAddItemId("");
                  setAddQty("1");
                }}
              >
                Add
              </Button>
            </div>
          </>
        )}
      </div>

      <p className="tabular text-sm text-ink-soft">
        {box.plannedUnits} unit{box.plannedUnits === 1 ? "" : "s"} across {box.lines.length}{" "}
        line{box.lines.length === 1 ? "" : "s"}
      </p>
    </section>
  );
}

function ContentRow({
  line,
  busy,
  onSet,
}: {
  line: BoxDetail["lines"][number];
  busy: boolean;
  onSet: (qty: number) => void;
}) {
  const [qty, setQty] = useState(String(line.plannedQty));
  const changed = qty !== String(line.plannedQty) && Number(qty) >= 1;
  const overStock = Number(qty) > line.totalQty;

  return (
    <li className="rounded-card border border-line bg-surface p-4">
      <div className="flex items-baseline justify-between gap-3">
        <p className="min-w-0 text-base font-medium text-ink">
          <span className="tabular font-mono text-sm text-ink-faint">{line.code}</span>{" "}
          {line.name}
        </p>
        {line.packedQty !== null && (
          <p className="tabular shrink-0 text-sm text-ink-faint">packed {line.packedQty}</p>
        )}
      </div>

      {/* The catalogue total, so an over-allocated box is visible where it is
          created rather than at the desk when somebody cannot find the stock. */}
      {overStock && (
        <p className="mt-1 text-sm text-warn">
          Only {line.totalQty} exist in the catalogue.
        </p>
      )}

      <div className="mt-3 flex items-center gap-2">
        <Input
          type="number"
          inputMode="numeric"
          min={1}
          value={qty}
          onChange={(e) => setQty(e.target.value)}
          aria-label={`How many ${line.name}`}
          className="tabular w-24"
        />
        <Button size="sm" disabled={!changed || busy} onClick={() => onSet(Number(qty))}>
          {busy ? "Saving…" : "Change"}
        </Button>
        <Button variant="ghostDanger" size="sm" disabled={busy} onClick={() => onSet(0)}>
          Remove
        </Button>
      </div>
    </li>
  );
}

function ReadOnlyContents({ box }: { box: BoxDetail }) {
  return (
    <ul className="space-y-1.5">
      {box.lines.map((line) => (
        <li
          key={line.boxItemId}
          className="flex items-baseline justify-between gap-3 rounded-card border border-line bg-surface px-4 py-3"
        >
          <span className="min-w-0 text-ink">
            <span className="tabular font-mono text-sm text-ink-faint">{line.code}</span>{" "}
            {line.name}
          </span>
          <span className="tabular shrink-0 text-ink-soft">
            ×{line.packedQty ?? line.plannedQty}
          </span>
        </li>
      ))}
    </ul>
  );
}

function Danger({ box }: { box: BoxDetail }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const blocked = box.deleteBlockedBecause;

  function remove() {
    setError(null);
    startTransition(async () => {
      const result = await deleteBoxAction(box.boxId);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      router.push("/setup/boxes");
      router.refresh();
    });
  }

  return (
    <section className="space-y-2 border-t border-line pt-5">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
        Delete this box
      </h2>

      {blocked ? (
        <p className="text-sm text-ink-soft">
          Box {box.label} cannot be deleted. {blocked} Deleting it would leave the record of
          what happened pointing at nothing.
        </p>
      ) : confirming ? (
        <>
          <p className="text-sm text-ink-soft">
            Delete Box {box.label} and its {box.lines.length} line
            {box.lines.length === 1 ? "" : "s"} of contents? The lead keeps everything else.
          </p>
          {error && <Notice tone="danger">{error}</Notice>}
          <div className="flex gap-2">
            <Button variant="danger" size="md" disabled={pending} onClick={remove}>
              {pending ? "Deleting…" : `Delete Box ${box.label}`}
            </Button>
            <Button variant="outline" size="md" disabled={pending} onClick={() => setConfirming(false)}>
              Keep it
            </Button>
          </div>
        </>
      ) : (
        <Button variant="outlineDanger" size="md" onClick={() => setConfirming(true)}>
          Delete this box
        </Button>
      )}
    </section>
  );
}
