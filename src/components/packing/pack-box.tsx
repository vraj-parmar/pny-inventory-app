"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import {
  markPackedAction,
  setPackedQtyAction,
  unpackBoxAction,
} from "@/app/(app)/packing/actions";
import { useOnline } from "@/components/offline-banner";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { isFullyCounted, issuableUnits } from "@/lib/boxes";
import type { PackingBox, PackingLine } from "@/lib/services/packing";

/**
 * Counting one box.
 *
 * The person using this is standing over an open crate with a phone in one
 * hand. Everything here follows from that:
 *
 *   EACH COUNT SAVES ON ITS OWN. A packer counts an item, records it and walks
 *   to the next shelf. Batching twelve counts behind one Save means a reload,
 *   a locked screen or a dropped connection costs all twelve.
 *
 *   "ALL THERE" IS ONE TAP, because most lines are complete and the common case
 *   should not cost a keyboard. The number input is for the exceptions.
 *
 *   NOTHING PRETENDS. A failed save reverts the number on screen and says so —
 *   never a tick for a request that did not land. While offline the controls are
 *   dead, beneath the banner that explains why.
 *
 * The counts are only load-bearing once the box is marked packed, so a
 * half-counted box left overnight is a perfectly good state and the screen does
 * not nag about it.
 */

type Saving = { boxItemId: string } | null;

export function PackBox({ box }: { box: PackingBox }) {
  const router = useRouter();
  const online = useOnline();

  const [lines, setLines] = useState<PackingLine[]>(box.lines);
  const [saving, setSaving] = useState<Saving>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const counted = lines.filter((l) => l.packedQty !== null).length;
  const ready = isFullyCounted(lines);
  const units = issuableUnits(lines, true);
  const planned = lines.reduce((sum, l) => sum + l.plannedQty, 0);
  const short = lines.filter((l) => l.packedQty !== null && l.packedQty < l.plannedQty).length;

  /**
   * A collected box is out of the building. Showing dead controls beside a
   * crate somebody is already carrying would be an invitation to argue with the
   * record; the record won when it was handed over.
   */
  if (box.isCollected) {
    return (
      <Notice tone="info" role={undefined}>
        Box {box.label} has already been handed over to {box.leadName}. Its contents can no
        longer change.
      </Notice>
    );
  }

  async function save(line: PackingLine, packedQty: number | null) {
    const previous = line.packedQty;
    setError(null);
    setSaving({ boxItemId: line.boxItemId });

    // Optimistic: the packer's thumb should not wait on tent wifi.
    setLines((current) =>
      current.map((l) => (l.boxItemId === line.boxItemId ? { ...l, packedQty } : l)),
    );

    const result = await setPackedQtyAction(line.boxItemId, packedQty);
    setSaving(null);

    if (!result.ok) {
      // Put it back. A number left on screen that never reached the database is
      // the one failure this whole flow exists to avoid.
      setLines((current) =>
        current.map((l) =>
          l.boxItemId === line.boxItemId ? { ...l, packedQty: previous } : l,
        ),
      );
      setError(result.message);
    }
  }

  function finish(action: "pack" | "unpack") {
    setError(null);
    startTransition(async () => {
      const result =
        action === "pack" ? await markPackedAction(box.boxId) : await unpackBoxAction(box.boxId);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      router.refresh();
    });
  }

  const busy = pending || saving !== null;

  if (box.isPacked) {
    return (
      <div className="space-y-4">
        <Notice tone="ok" role={undefined}>
          <span className="font-semibold">Packed.</span> {units} of {planned} unit
          {planned === 1 ? "" : "s"} found
          {short > 0 && ` · ${short} line${short === 1 ? "" : "s"} short`}. This is what the
          desk will hand over.
        </Notice>

        <Counted lines={lines} />

        {error && <Notice tone="danger">{error}</Notice>}

        <div className="space-y-2">
          <p className="text-sm text-ink-soft">
            Un-packing keeps every count and puts the box back in the queue, so a wrong tap
            costs one tap and not a re-count.
          </p>
          <Button
            variant="secondary"
            size="lg"
            block
            disabled={busy || !online}
            onClick={() => finish("unpack")}
          >
            {pending ? "Un-packing…" : "Un-pack and change the counts"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-soft">
        {counted} of {lines.length} counted. Each one saves as you go.
      </p>

      {lines.length === 0 && (
        <Notice tone="warn" role={undefined}>
          This box has nothing in it yet. Its contents are set in Setup, and there is nothing
          to count until they are.
        </Notice>
      )}

      <ul className="space-y-2">
        {lines.map((line) => (
          <LineRow
            key={line.boxItemId}
            line={line}
            disabled={!online || busy}
            saving={saving?.boxItemId === line.boxItemId}
            onSave={(qty) => save(line, qty)}
          />
        ))}
      </ul>

      {error && <Notice tone="danger">{error}</Notice>}

      {lines.length > 0 && (
        <div className="space-y-2 border-t border-line pt-4">
          {!ready && (
            <p className="text-sm text-ink-soft">
              {lines.length - counted} item{lines.length - counted === 1 ? "" : "s"} still to
              count.
            </p>
          )}
          {ready && (
            <p className="text-sm text-ink-soft">
              {units} of {planned} unit{planned === 1 ? "" : "s"} found
              {short > 0 && ` · ${short} line${short === 1 ? "" : "s"} short`}. Once packed,
              this is what the desk hands over.
            </p>
          )}
          {/* A visible blocking reason must disable the action, or the button
              invites a tap that fails — or worse, succeeds in a way the message
              said it should not. */}
          <Button
            size="lg"
            block
            disabled={!ready || busy || !online}
            onClick={() => finish("pack")}
          >
            {pending ? "Marking packed…" : "Mark packed"}
          </Button>
        </div>
      )}
    </div>
  );
}

/** The read-only list shown once a box is packed. */
function Counted({ lines }: { lines: PackingLine[] }) {
  return (
    <ul className="space-y-1.5">
      {lines.map((line) => {
        const found = line.packedQty ?? line.plannedQty;
        return (
          <li
            key={line.boxItemId}
            className="flex items-baseline justify-between gap-3 rounded-card border border-line bg-surface px-4 py-3"
          >
            <span className="min-w-0 text-ink">
              <span className="tabular font-mono text-sm text-ink-faint">{line.code}</span>{" "}
              {line.name}
            </span>
            <span className="tabular shrink-0 text-right">
              <span className="text-base font-semibold text-ink">{found}</span>
              {found < line.plannedQty && (
                <span className="text-sm text-warn">
                  {" "}
                  of {line.plannedQty}
                </span>
              )}
              {found > line.plannedQty && (
                <span className="text-sm text-ink-faint"> · {line.plannedQty} planned</span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function LineRow({
  line,
  disabled,
  saving,
  onSave,
}: {
  line: PackingLine;
  disabled: boolean;
  saving: boolean;
  onSave: (qty: number | null) => void;
}) {
  const [draft, setDraft] = useState("");
  const counted = line.packedQty !== null;
  const complete = counted && line.packedQty! >= line.plannedQty;

  function commitDraft() {
    const trimmed = draft.trim();
    if (trimmed === "") return;
    const parsed = Number(trimmed);
    if (!Number.isInteger(parsed) || parsed < 0) return;
    setDraft("");
    onSave(parsed);
  }

  return (
    <li
      className={`rounded-card border p-4 ${
        !counted
          ? "border-line bg-surface"
          : complete
            ? "border-ok/30 bg-ok-soft"
            : "border-warn/30 bg-warn-soft"
      }`}
    >
      <div className="flex items-baseline justify-between gap-3">
        <p className="min-w-0 text-base font-medium text-ink">
          <span className="tabular font-mono text-sm text-ink-faint">{line.code}</span>{" "}
          {line.name}
        </p>
        <p className="tabular shrink-0 text-sm text-ink-soft">planned {line.plannedQty}</p>
      </div>

      {counted && (
        <p className="tabular mt-1 text-sm font-semibold text-ink">
          {saving ? (
            <span className="text-ink-soft">Saving…</span>
          ) : line.packedQty === line.plannedQty ? (
            <span className="text-ok">All {line.plannedQty} there</span>
          ) : line.packedQty! > line.plannedQty ? (
            <span className="text-ink">
              {line.packedQty} found · {line.packedQty! - line.plannedQty} more than planned
            </span>
          ) : (
            <span className="text-warn">
              {line.packedQty} found · {line.plannedQty - line.packedQty!} short
            </span>
          )}
        </p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {/* The common case, one tap, sized for a cold hand. */}
        <Button
          variant={counted ? "outline" : "primary"}
          size="sm"
          disabled={disabled}
          onClick={() => onSave(line.plannedQty)}
        >
          All {line.plannedQty} there
        </Button>

        <input
          type="number"
          inputMode="numeric"
          min={0}
          value={draft}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitDraft}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitDraft();
            }
          }}
          placeholder="or count"
          aria-label={`How many ${line.name} are in the box`}
          className="tabular min-h-11 w-24 rounded-control border border-line bg-surface px-3 text-base text-ink disabled:opacity-60"
        />

        {counted && (
          // A way back to "not counted" that is not a wrong number. A packer who
          // taps the wrong row needs an undo, and 0 is a real answer meaning
          // "none in the crate" — it cannot double as "ignore me".
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={() => onSave(null)}
          >
            Clear
          </Button>
        )}
      </div>
    </li>
  );
}
