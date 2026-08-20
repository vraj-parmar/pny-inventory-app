import Link from "next/link";
import { redirect } from "next/navigation";

import { hasCapability } from "@/lib/capabilities";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/service";

export const metadata = { title: "Admin · PNY Inventory" };

export default async function AdminPage() {
  const user = await requireUser();
  if (!hasCapability(user, "item.manage")) redirect("/");

  const [people, items, withPhone] = await Promise.all([
    db.person.count({ where: { isActive: true } }),
    db.item.count({ where: { isActive: true } }),
    // A count, never the numbers themselves.
    db.personContact.count({ where: { phone: { not: null } } }),
  ]);

  const cards = [
    {
      href: "/admin/import",
      title: "Import",
      detail: "Load the directory and item catalogue from a spreadsheet.",
      capability: "import.run" as const,
    },
    {
      href: "/admin/people",
      title: "People",
      detail: `${people} in the directory · ${withPhone} with a contact number.`,
      capability: "person.lookup" as const,
    },
    {
      href: "/inventory",
      title: "Inventory",
      detail: `${items} items in the catalogue.`,
      capability: "item.view" as const,
    },
    {
      href: "/admin/temporary",
      title: "Temporary IDs",
      detail: "Issue an ID to somebody who is not in the directory, and close them out afterwards.",
      capability: "person.createTemporary" as const,
    },
    {
      href: "/admin/reconciliation",
      title: "Reconciliation",
      detail: "Check the stored quantities against the allocation ledger.",
      capability: "reconciliation.run" as const,
    },
    {
      href: "/admin/users",
      title: "Volunteers",
      detail: "Who can sign in, their role and gender scope.",
      capability: "user.manage" as const,
    },
  ].filter((card) => hasCapability(user, card.capability));

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 md:px-6 md:py-8">
      <h1 className="mb-6 text-2xl font-semibold tracking-tight text-ink">Admin</h1>

      <ul className="grid gap-3 sm:grid-cols-2">
        {cards.map((card) => (
          <li key={card.href}>
            <Link
              href={card.href}
              className="block h-full rounded-[--radius-card] border border-line bg-surface p-5 transition-colors hover:bg-surface-sunken"
            >
              <p className="font-semibold text-ink">{card.title}</p>
              <p className="mt-1 text-sm text-ink-soft">{card.detail}</p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
