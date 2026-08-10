import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { CompleteReceiving } from "@/components/complete-receiving";
import { ManifestAdder } from "@/components/manifest-adder";
import { ReceivingLine } from "@/components/receiving-line";
import { EmptyState } from "@/components/states";
import { Chip } from "@/components/status-chip";
import { hasCapability } from "@/lib/capabilities";
import { getShipment } from "@/lib/services/shipments";
import { listItems } from "@/lib/services/items";
import { requireUser } from "@/lib/service";

/** Receiving screen — count what arrived and give it a home (FR-84). */

export default async function ShipmentPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requireUser();
  if (!hasCapability(user, "transit.view")) redirect("/");

  const shipment = await getShipment(id);
  if (!shipment) notFound();

  const canReceive = hasCapability(user, "receiving.perform");
  const canManage = hasCapability(user, "transit.manage");
  const received = shipment.status === "RECEIVED";
  const allCounted = shipment.total > 0 && shipment.counted === shipment.total;

  const items = canManage && !received ? await listItems({ sort: "code" }) : [];
  const onManifest = new Set(shipment.lines.map((line) => line.itemId));

  const unitsArriving = shipment.lines.reduce(
    (sum, line) => sum + (line.receivedQty ?? 0),
    0,
  );
  const discrepancies = shipment.lines.filter(
    (line) => line.receivedQty !== null && line.receivedQty !== line.expectedQty,
  ).length;

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 md:px-6 md:py-8">
      <Link
        href="/transit"
        className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-ink-soft hover:text-ink"
      >
        <span aria-hidden="true">←</span> Transit
      </Link>

      <header className="mb-5">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">
            {shipment.reference}
          </h1>
          <Chip tone={received ? "ok" : "info"}>
            {received ? "Received" : shipment.status.toLowerCase()}
          </Chip>
        </div>
        <p className="mt-1 text-sm text-ink-soft">
          {shipment.origin} → {shipment.destination} · {shipment.mode.toLowerCase().replace("_", " ")}
        </p>
      </header>

      {shipment.total > 0 && (
        <div className="mb-5 grid grid-cols-3 gap-2">
          <Figure label="Counted" value={`${shipment.counted}/${shipment.total}`} />
          <Figure label="Units" value={unitsArriving} />
          <Figure
            label="Discrepancies"
            value={discrepancies}
            tone={discrepancies > 0 ? "warn" : "muted"}
          />
        </div>
      )}

      {shipment.lines.length === 0 ? (
        <EmptyState
          title="Nothing on this manifest yet"
          detail="Add the items this shipment is carrying, then count them as they come off."
        />
      ) : (
        <ul className="space-y-3">
          {shipment.lines.map((line) => (
            <ReceivingLine
              key={line.id}
              line={line}
              shipmentId={shipment.id}
              readOnly={received || !canReceive}
            />
          ))}
        </ul>
      )}

      {canManage && !received && (
        <div className="mt-5">
          <ManifestAdder
            shipmentId={shipment.id}
            items={items
              .filter((item) => !onManifest.has(item.id))
              .map((item) => ({ id: item.id, code: item.code, name: item.name }))}
          />
        </div>
      )}

      {canReceive && !received && shipment.lines.length > 0 && (
        <div className="mt-6">
          <CompleteReceiving
            shipmentId={shipment.id}
            allCounted={allCounted}
            remaining={shipment.total - shipment.counted}
            unitsArriving={unitsArriving}
            lines={shipment.lines.map((line) => ({
              code: line.code,
              currentTotalQty: line.currentTotalQty,
              receivedQty: line.receivedQty ?? 0,
            }))}
          />
        </div>
      )}

      {received && (
        <p className="mt-6 rounded-[--radius-card] border border-ok/30 bg-ok-soft p-4 text-sm text-ok">
          <strong>Received.</strong> {unitsArriving} units were added to tent stock.
          This cannot be undone — use a stock adjustment on the item to correct a
          count.
        </p>
      )}
    </div>
  );
}

function Figure({
  label,
  value,
  tone = "neutral",
}: {
  label: string;
  value: string | number;
  tone?: "neutral" | "warn" | "muted";
}) {
  const tones = {
    neutral: "text-ink",
    warn: "text-warn",
    muted: "text-ink-faint",
  };
  return (
    <div className="rounded-[--radius-control] border border-line bg-surface p-3 text-center">
      <p className={`tabular text-xl font-semibold ${tones[tone]}`}>{value}</p>
      <p className="text-xs text-ink-soft">{label}</p>
    </div>
  );
}
