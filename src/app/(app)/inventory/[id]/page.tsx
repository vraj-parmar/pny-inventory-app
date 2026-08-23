import Link from "next/link";
import { notFound } from "next/navigation";

import { PlaceLabel } from "@/components/place-label";
import { placesForItems } from "@/lib/services/entitlements";
import { StockStatusChip } from "@/components/status-chip";
import { hasCapability } from "@/lib/capabilities";
import { getItem } from "@/lib/services/items";
import { requireUser } from "@/lib/service";

/** Item detail — the full picture for one item. */

export default async function ItemDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requireUser();
  const item = await getItem(id);

  if (!item) notFound();

  // Where it physically is. Racks and rows are gone; a container is the answer.
  const places = (await placesForItems([item.id])).get(item.id) ?? { boxes: [], bags: [] };

  const canManage = hasCapability(user, "item.manage");
  const q = item.quantities;

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 md:px-6 md:py-8">
      <Link
        href="/inventory"
        className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-ink-soft hover:text-ink"
      >
        <span aria-hidden="true">←</span> Inventory
      </Link>

      <header className="mb-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="tabular font-mono text-base font-semibold text-brand">
            {item.code}
          </span>
          <StockStatusChip status={item.status} />
          {!item.isActive && (
            <span className="text-xs font-medium text-ink-faint">Inactive</span>
          )}
        </div>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight text-ink">
          {item.name}
        </h1>
        {item.category && (
          <p className="mt-1 text-sm text-ink-soft">{item.category}</p>
        )}
      </header>

      <section className="mb-4 rounded-card border border-line bg-surface p-5">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
          Quantities
        </h2>
        <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Figure label="Available" value={q.available} tone="ok" />
          <Figure label="On loan" value={q.onLoan} tone={q.onLoan > 0 ? "info" : "muted"} />
          <Figure
            label="Damaged"
            value={q.damagedQty}
            tone={q.damagedQty > 0 ? "warn" : "muted"}
          />
          <Figure
            label="Lost"
            value={q.lostQty}
            tone={q.lostQty > 0 ? "danger" : "muted"}
          />
        </dl>
        <p className="mt-4 border-t border-line pt-3 text-xs text-ink-faint">
          {q.totalQty} total ={" "}
          <span className="tabular">{q.available}</span> available +{" "}
          <span className="tabular">{q.onLoan}</span> on loan +{" "}
          <span className="tabular">{q.damagedQty}</span> damaged +{" "}
          <span className="tabular">{q.lostQty}</span> lost
        </p>
      </section>

      <section className="mb-4 rounded-card border border-line bg-surface p-5">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
          Location
        </h2>
        <p className="mt-2">
          <PlaceLabel boxes={places.boxes} bags={places.bags} className="text-base" />
        </p>
        {canManage && (
          <Link
            href={`/inventory/${item.id}/edit`}
            className="mt-3 inline-flex min-h-11 items-center rounded-control border border-line px-4 text-sm font-medium text-ink"
          >
            Edit item
          </Link>
        )}
      </section>

      {item.description && (
        <section className="mb-4 rounded-card border border-line bg-surface p-5">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
            Description
          </h2>
          <p className="mt-2 whitespace-pre-wrap text-sm text-ink-soft">
            {item.description}
          </p>
        </section>
      )}

      <section className="rounded-card border border-line bg-surface p-5">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
          Who has it out
        </h2>
        <p className="mt-2 text-sm text-ink-faint">
          {q.onLoan === 0
            ? "Nobody currently has this item out."
            : "Holder details arrive with check-out in week 2."}
        </p>
      </section>
    </div>
  );
}

const FIGURE_TONES = {
  ok: "text-ok",
  info: "text-info",
  warn: "text-warn",
  danger: "text-danger",
  muted: "text-ink-faint",
} as const;

function Figure({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: keyof typeof FIGURE_TONES;
}) {
  return (
    <div>
      <dt className="text-xs text-ink-soft">{label}</dt>
      <dd className={`tabular mt-0.5 text-2xl font-semibold ${FIGURE_TONES[tone]}`}>
        {value}
      </dd>
    </div>
  );
}
