import { redirect } from "next/navigation";

import { ImportPanel } from "@/components/import-panel";
import { hasCapability } from "@/lib/capabilities";
import { requireUser } from "@/lib/service";

export const metadata = { title: "Import · PNY Inventory" };

export default async function ImportPage() {
  const user = await requireUser();
  if (!hasCapability(user, "import.run")) redirect("/");

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 md:px-6 md:py-8">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Import</h1>
        <p className="mt-1 text-sm text-ink-soft">
          Every import previews first and must be confirmed. Imports never delete
          anyone or anything — re-running an updated file is safe.
        </p>
      </header>

      <div className="space-y-5">
        <ImportPanel
          kind="directory"
          title="Directory"
          description="The people who may collect. An SID that is not here cannot check anything out."
          columns={{
            required: ["SID", "FirstName", "Surname", "Gender"],
            optional: ["Phone", "Email"],
          }}
        />

        <ImportPanel
          kind="catalogue"
          title="Item catalogue"
          description="Props and costumes. Codes in the file are kept exactly as given — nothing is renumbered."
          columns={{
            required: ["Name", "TotalQty", "and either Code or Type"],
            optional: ["Category", "Origin", "Rack", "Row", "Box", "Notes"],
          }}
        />
      </div>

      <section className="mt-6 rounded-[--radius-card] border border-line bg-surface p-5 text-sm text-ink-soft">
        <h2 className="text-sm font-semibold text-ink">Notes</h2>
        <ul className="mt-2 space-y-1.5">
          <li>
            <strong className="text-ink">Gender is required</strong> on every
            person. Access is scoped by it, so someone without one is invisible
            to every scoped volunteer.
          </li>
          <li>
            <strong className="text-ink">Nothing is ever deleted.</strong> Someone
            missing from a later file keeps their records — they may still have
            items out.
          </li>
          <li>
            <strong className="text-ink">All or nothing.</strong> One bad row
            stops the whole import, with the row number, so you never get a
            half-loaded directory.
          </li>
          <li>
            Phone numbers without a country code are read as French and flagged
            in the preview for review.
          </li>
        </ul>
      </section>
    </div>
  );
}
