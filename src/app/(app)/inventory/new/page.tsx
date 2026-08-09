import Link from "next/link";
import { redirect } from "next/navigation";

import { ItemForm } from "@/components/item-form";
import { hasCapability } from "@/lib/capabilities";
import { requireUser } from "@/lib/service";

import { createItemAction } from "../actions";

export const metadata = { title: "Add item · PNY Inventory" };

export default async function NewItemPage() {
  const user = await requireUser();

  // Layout gating is a UX affordance; createItem re-checks server-side.
  if (!hasCapability(user, "item.manage")) redirect("/inventory");

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 md:px-6 md:py-8">
      <Link
        href="/inventory"
        className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-ink-soft hover:text-ink"
      >
        <span aria-hidden="true">←</span> Inventory
      </Link>

      <h1 className="mb-1 text-2xl font-semibold tracking-tight text-ink">Add item</h1>
      <p className="mb-6 text-sm text-ink-soft">
        The code is assigned automatically — the next free number for the type.
      </p>

      <ItemForm
        action={createItemAction}
        submitLabel="Create item"
        cancelHref="/inventory"
        values={{
          type: "PROP",
          name: "",
          category: "",
          description: "",
          totalQty: 0,
          origin: "LONDON",
          rack: null,
          rowLetter: null,
          box: null,
        }}
      />
    </div>
  );
}
