import Link from "next/link";

import {
  InventoryEditor,
  type InventoryRow,
} from "@/components/setup/inventory-editor";
import { listItems } from "@/lib/services/items";
import { requireCapability } from "@/lib/service";

/**
 * Stock counts, correctable.
 *
 * Built for one moment: a count is under way, somebody finds more or fewer of
 * something than the system believes, and needs it fixed in seconds without
 * leaving the shelf.
 *
 * QUANTITY ONLY. Not a catalogue editor — no renaming, no creating, no
 * deleting. Those are rarer, riskier, and belong on their own screen rather
 * than one row away from a number somebody is typing at speed.
 */

export const metadata = { title: "Stock · PNY Inventory" };

interface SearchParams {
  q?: string;
  type?: string;
}

export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await requireCapability("item.manage");

  const params = await searchParams;
  const type = params.type === "PROP" || params.type === "COSTUME" ? params.type : "all";

  const items = await listItems({
    ...(params.q ? { search: params.q } : {}),
    type,
    sort: "code",
  });

  const rows: InventoryRow[] = items.map((item) => ({
    id: item.id,
    code: item.code,
    name: item.name,
    type: item.type,
    totalQty: item.totalQty,
    onLoanQty: item.quantities.onLoan,
    damagedQty: item.damagedQty,
    lostQty: item.lostQty,
    available: item.quantities.available,
  }));

  const filtered = Boolean(params.q) || type !== "all";
  const totalUnits = rows.reduce((s, r) => s + r.totalQty, 0);
  const onLoan = rows.reduce((s, r) => s + r.onLoanQty, 0);

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 md:px-6 md:py-8">
      <Link
        href="/setup"
        className="mb-4 inline-flex min-h-11 items-center text-sm font-medium text-ink-soft hover:text-ink"
      >
        ← Setup
      </Link>

      <header className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Stock</h1>
        <p className="tabular mt-1 text-sm text-ink-soft">
          {rows.length} item{rows.length === 1 ? "" : "s"} · {totalUnits.toLocaleString()} unit
          {totalUnits === 1 ? "" : "s"} in total
          {onLoan > 0 && ` · ${onLoan.toLocaleString()} on loan`}
        </p>
      </header>

      {/* Stated once, at the top, rather than repeated on every blocked row:
          during a count everything is out, so totals can only go up. */}
      {onLoan > 0 && (
        <p className="mb-5 rounded-control border border-info/30 bg-info-soft p-3 text-sm text-info">
          {onLoan.toLocaleString()} units are currently on loan. A total cannot be set below what
          is out — record shortages as damaged or lost when they come back, not by lowering the
          total.
        </p>
      )}

      <form method="get" className="mb-5 flex flex-wrap gap-2">
        <input
          name="q"
          defaultValue={params.q ?? ""}
          placeholder="Code or name"
          aria-label="Search stock"
          className="min-h-12 min-w-0 flex-1 rounded-control border border-line bg-surface px-3.5 text-base text-ink"
        />
        <select
          name="type"
          defaultValue={type}
          aria-label="Filter by type"
          className="min-h-12 rounded-control border border-line bg-surface px-3 text-base text-ink"
        >
          <option value="all">Props and costumes</option>
          <option value="PROP">Props</option>
          <option value="COSTUME">Costumes</option>
        </select>
        <button
          type="submit"
          className="min-h-12 rounded-control bg-ink px-4 text-sm font-medium text-white"
        >
          Filter
        </button>
        {filtered && (
          <Link
            href="/setup/inventory"
            className="flex min-h-12 items-center rounded-control border border-line px-4 text-sm font-medium text-ink-soft"
          >
            Clear
          </Link>
        )}
      </form>

      <InventoryEditor rows={rows} />
    </div>
  );
}
