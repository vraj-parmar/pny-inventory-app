import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { ItemForm } from "@/components/item-form";
import { hasCapability } from "@/lib/capabilities";
import { getItem } from "@/lib/services/items";
import { requireUser } from "@/lib/service";

import { updateItemAction } from "../../actions";

export const metadata = { title: "Edit item · PNY Inventory" };

export default async function EditItemPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requireUser();

  if (!hasCapability(user, "item.manage")) redirect(`/inventory/${id}`);

  const item = await getItem(id);
  if (!item) notFound();

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 md:px-6 md:py-8">
      <Link
        href={`/inventory/${id}`}
        className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-ink-soft hover:text-ink"
      >
        <span aria-hidden="true">←</span> {item.code}
      </Link>

      <h1 className="mb-1 text-2xl font-semibold tracking-tight text-ink">
        Edit {item.code}
      </h1>
      <p className="mb-6 text-sm text-ink-soft">
        Changes are recorded in the audit log with the previous values.
      </p>

      <ItemForm
        action={updateItemAction}
        submitLabel="Save changes"
        cancelHref={`/inventory/${id}`}
        values={{
          id: item.id,
          type: item.type,
          name: item.name,
          category: item.category ?? "",
          description: item.description ?? "",
          totalQty: item.totalQty,
          origin: item.origin,
          rack: item.rack,
          rowLetter: item.rowLetter,
          box: item.box,
        }}
      />
    </div>
  );
}
