"use client";

import { useState } from "react";

import { setItemTotalAction } from "@/app/(app)/setup/allocation-actions";
import { useOnline } from "@/components/offline-banner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/card";

/**
 * Correcting stock counts, an item at a time.
 *
 * The job this exists for: somebody is walking the shelves during a count and
 * finds three more garlands than the system thinks exist. One number, typed,
 * saved, move on.
 *
 * ONE EDITABLE NUMBER PER ROW. Damaged and lost are shown but not editable —
 * they are set through the return desk where a volunteer is holding the broken
 * thing. Two screens writing the same figure is how they start disagreeing.
 *
 * THE OTHER NUMBERS ARE SHOWN because the editable one is meaningless without
 * them. During a stocktake everything is on loan, so `available` reads 0 and
 * the total refuses to go down — which is baffling unless the row also says
 * "150 on loan" right beside it.
 *
 * SAVES ONE ROW AT A TIME, on an explicit press. No autosave, no save per
 * keystroke: this is a correction to real stock, not a draft, and the database
 * is billed by the second.
 */

export interface InventoryRow {
  id: string;
  code: string;
  name: string;
  type: "PROP" | "COSTUME";
  totalQty: number;
  onLoanQty: number;
  damagedQty: number;
  lostQty: number;
  available: number;
}

export function InventoryEditor({ rows }: { rows: InventoryRow[] }) {
  const online = useOnline();
  const [items, setItems] = useState(rows);
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<Record<string, number>>({});

  async function save(row: InventoryRow, next: number) {
    setBusy(row.id);
    setErrors((e) => ({ ...e, [row.id]: "" }));

    const result = await setItemTotalAction(row.id, next);
    setBusy(null);

    if (!result.ok) {
      // The number on screen stays as typed so it can be corrected, but nothing
      // pretends it was accepted.
      setErrors((e) => ({ ...e, [row.id]: result.message }));
      return;
    }

    setItems((current) =>
      current.map((i) =>
        i.id === row.id
          ? { ...i, totalQty: result.data.totalQty, available: result.data.totalQty - i.onLoanQty - i.damagedQty - i.lostQty }
          : i,
      ),
    );
    setSaved((s) => ({ ...s, [row.id]: result.data.totalQty }));
  }

  if (items.length === 0) {
    return (
      <Notice tone="info" role={undefined}>
        Nothing matches that filter.
      </Notice>
    );
  }

  return (
    <ul className="space-y-2">
      {items.map((row) => (
        <Row
          key={row.id}
          row={row}
          disabled={!online || busy !== null}
          busy={busy === row.id}
          error={errors[row.id] ?? ""}
          justSaved={saved[row.id] === row.totalQty}
          onSave={(n) => save(row, n)}
          onEdit={() => setErrors((e) => ({ ...e, [row.id]: "" }))}
        />
      ))}
    </ul>
  );
}

function Row({
  row,
  disabled,
  busy,
  error,
  justSaved,
  onSave,
  onEdit,
}: {
  row: InventoryRow;
  disabled: boolean;
  busy: boolean;
  error: string;
  justSaved: boolean;
  onSave: (n: number) => void;
  onEdit: () => void;
}) {
  const [draft, setDraft] = useState(String(row.totalQty));

  const parsed = Number(draft.trim());
  const valid = draft.trim() !== "" && Number.isInteger(parsed) && parsed >= 0;
  const changed = valid && parsed !== row.totalQty;

  /**
   * The floor, computed here too so the row can explain itself BEFORE somebody
   * presses save. The server re-checks it under a lock — this is a courtesy,
   * never the guard.
   */
  const floor = row.onLoanQty + row.damagedQty + row.lostQty;
  const belowFloor = valid && parsed < floor;

  return (
    <li className="rounded-card border border-line bg-surface p-4">
      <div className="flex items-baseline justify-between gap-3">
        <p className="min-w-0 text-base font-medium text-ink">
          <span className="tabular font-mono text-sm text-ink-faint">{row.code}</span> {row.name}
        </p>
        <span className="tabular shrink-0 text-sm text-ink-faint">
          {row.type === "PROP" ? "Prop" : "Costume"}
        </span>
      </div>

      {/* The context that makes the editable number mean something. */}
      <p className="tabular mt-1 text-sm text-ink-soft">
        {row.onLoanQty > 0 && <span className="text-warn">{row.onLoanQty} on loan · </span>}
        {row.damagedQty > 0 && <span>{row.damagedQty} damaged · </span>}
        {row.lostQty > 0 && <span>{row.lostQty} lost · </span>}
        {row.available} available
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="text-sm text-ink-soft" htmlFor={`qty-${row.id}`}>
          Total
        </label>
        <Input
          id={`qty-${row.id}`}
          type="number"
          inputMode="numeric"
          min={0}
          value={draft}
          disabled={disabled}
          onChange={(e) => {
            setDraft(e.target.value);
            onEdit();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && changed && !belowFloor) onSave(parsed);
          }}
          className="tabular w-28"
        />
        {/* A visible blocking reason disables the action — a live button here
            would invite a press that the server is certain to refuse. */}
        <Button
          size="sm"
          disabled={disabled || !changed || belowFloor || error !== ""}
          onClick={() => onSave(parsed)}
        >
          {busy ? "Saving…" : "Save"}
        </Button>
        {justSaved && !changed && <span className="text-sm font-medium text-ok">Saved</span>}
      </div>

      {belowFloor && (
        <p className="mt-2 text-sm text-warn">
          Cannot go below {floor} — {row.onLoanQty} on loan, {row.damagedQty} damaged,{" "}
          {row.lostQty} lost. Those have to come back first.
        </p>
      )}
      {error && (
        <div className="mt-2">
          <Notice tone="danger">{error}</Notice>
        </div>
      )}
    </li>
  );
}
