import Link from "next/link";
import { redirect } from "next/navigation";

import { NewShipment } from "@/components/new-shipment";
import { EmptyState } from "@/components/states";
import { Chip } from "@/components/status-chip";
import { hasCapability } from "@/lib/capabilities";
import { db } from "@/lib/db";
import { listShipments } from "@/lib/services/shipments";
import { requireUser } from "@/lib/service";

export const metadata = { title: "Transit · PNY Inventory" };

const LEG_LABEL: Record<string, string> = {
  ARRIVE_LONDON: "Arriving at London",
  LONDON_TO_PARIS: "London → Paris",
  ARRIVE_PARIS: "Arriving in Paris",
  OUTBOUND_FROM_PARIS: "Leaving Paris",
};

export default async function TransitPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string }>;
}) {
  const { show } = await searchParams;
  const user = await requireUser();
  if (!hasCapability(user, "transit.view")) redirect("/");

  const [shipments, unlocated] = await Promise.all([
    listShipments(show === "all" ? "all" : "open"),
    db.item.count({
      where: { isActive: true, OR: [{ rack: null }, { rowLetter: null }, { box: null }] },
    }),
  ]);

  const canManage = hasCapability(user, "transit.manage");

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 md:px-6 md:py-8">
      <header className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Transit</h1>
        <p className="mt-1 text-sm text-ink-soft">
          Shipments into Paris, and counting them into the tent.
        </p>
      </header>

      {unlocated > 0 && (
        <Link
          href="/inventory?located=missing"
          className="mb-5 block rounded-[--radius-card] border border-warn/30 bg-warn-soft p-4"
        >
          <p className="text-sm font-semibold text-warn">
            {unlocated} item{unlocated === 1 ? "" : "s"} have no rack, row or box
          </p>
          <p className="mt-0.5 text-sm text-ink-soft">
            They will reach a pick-list as &ldquo;Location not set&rdquo; and send a
            volunteer wandering. Tap to review.
          </p>
        </Link>
      )}

      {canManage && (
        <div className="mb-5">
          <NewShipment />
        </div>
      )}

      {shipments.length === 0 ? (
        <EmptyState
          title={show === "all" ? "No shipments yet" : "Nothing waiting to be received"}
          detail={
            show === "all"
              ? "Create a shipment to record what is on its way and count it when it lands."
              : "Everything created so far has been received."
          }
        />
      ) : (
        <ul className="space-y-2">
          {shipments.map((shipment) => (
            <li key={shipment.id}>
              <Link
                href={`/transit/${shipment.id}`}
                className="flex items-center justify-between gap-3 rounded-[--radius-card] border border-line bg-surface p-4 transition-colors hover:bg-surface-sunken"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-medium text-ink">
                      {shipment.reference}
                    </span>
                    <Chip tone={shipment.status === "RECEIVED" ? "ok" : "info"}>
                      {shipment.status === "RECEIVED" ? "Received" : "Open"}
                    </Chip>
                  </div>
                  <p className="mt-0.5 text-sm text-ink-soft">
                    {LEG_LABEL[shipment.leg] ?? shipment.leg} ·{" "}
                    {shipment.mode.toLowerCase().replace("_", " ")}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="tabular text-sm font-medium text-ink">
                    {shipment.countedCount}/{shipment.lineCount}
                  </p>
                  <p className="text-xs text-ink-faint">counted</p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-5 text-sm">
        <Link
          href={show === "all" ? "/transit" : "/transit?show=all"}
          className="font-medium text-brand"
        >
          {show === "all" ? "Show only open shipments" : "Show received shipments too"}
        </Link>
      </p>
    </div>
  );
}
