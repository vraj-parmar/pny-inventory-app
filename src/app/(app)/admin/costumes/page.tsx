import { redirect } from "next/navigation";

import { CostumePaste } from "@/components/costume-paste";
import { hasCapability } from "@/lib/capabilities";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/service";

/**
 * Costume inventory.
 *
 * The counts at the top are the point of the screen as much as the paste box:
 * before the event somebody needs to be able to glance at this and know whether
 * the inventory is loaded, half-loaded, or not there at all.
 */

export const metadata = { title: "Costumes · PNY Inventory" };

export default async function CostumesPage() {
  const user = await requireUser();
  if (!hasCapability(user, "item.manage")) redirect("/");

  const [costumes, bags, placements] = await Promise.all([
    db.item.count({ where: { type: "COSTUME", isActive: true } }),
    db.bag.count(),
    db.bagItem.aggregate({ _sum: { qty: true } }),
  ]);

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 md:px-6 md:py-8">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Costumes</h1>
        <p className="mt-1 text-sm text-ink-soft">
          Costumes are stored in bags and allocated to people. A bag belongs to
          nobody — it only says where to find something.
        </p>
      </header>

      <div className="mb-6 grid grid-cols-3 gap-3">
        <Stat label="Costumes" value={costumes} />
        <Stat label="Bags" value={bags} />
        <Stat label="Items in bags" value={placements._sum.qty ?? 0} />
      </div>

      <CostumePaste />
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-card border border-line bg-surface p-4">
      <p className="text-sm text-ink-soft">{label}</p>
      <p className="tabular mt-1 text-2xl font-semibold text-ink">{value}</p>
    </div>
  );
}
