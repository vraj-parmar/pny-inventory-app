import Link from "next/link";

import {
  BoxAllocationPaste,
  CostumeAllocationPaste,
} from "@/components/setup/allocation-paste";
import { Notice } from "@/components/ui/card";
import { requireCapability } from "@/lib/service";

/**
 * Bulk paste.
 *
 * Moved off the Setup hub, because these two panels are tall and they are not
 * the common case — most changes are one row, and one row now has a screen of
 * its own. Re-cutting forty groups at once is what this is for.
 *
 * The warning at the top is load-bearing. A paste REPLACES the contents of
 * every box it names, which is right when the sheet is the source of truth and
 * catastrophic when somebody is using it to change one line of one box.
 */

export const metadata = { title: "Bulk paste · PNY Inventory" };

export default async function ImportPage() {
  await requireCapability("item.manage");

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 md:px-6 md:py-8">
      <Link
        href="/setup"
        className="mb-4 inline-flex min-h-11 items-center text-sm font-medium text-ink-soft hover:text-ink"
      >
        ← Setup
      </Link>

      <header className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Bulk paste</h1>
        <p className="mt-1 text-sm text-ink-soft">
          For a whole sheet at once. To change one box or one person, edit it directly.
        </p>
      </header>

      <div className="mb-6">
        <Notice tone="warn" role={undefined}>
          <span className="font-semibold">A paste replaces, it does not merge.</span> Every box
          it names has its contents rewritten to match the sheet, and a packed box goes back in
          the queue to be re-counted. Boxes that have already been collected are skipped and
          left alone.
        </Notice>
      </div>

      <section className="mb-6">
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-ink-faint">
          Boxes of props, per group
        </h2>
        <BoxAllocationPaste />
      </section>

      <section>
        <h2 className="mb-3 text-xs font-semibold uppercase tracking-wide text-ink-faint">
          Costumes, per person
        </h2>
        <CostumeAllocationPaste />
      </section>
    </div>
  );
}
