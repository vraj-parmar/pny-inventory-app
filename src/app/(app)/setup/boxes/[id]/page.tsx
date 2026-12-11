import Link from "next/link";
import { notFound } from "next/navigation";

import { EditBox, type PropOption } from "@/components/setup/edit-box";
import { getBox } from "@/lib/services/boxes";
import { listItems } from "@/lib/services/items";
import { formatDay } from "@/lib/dates";

/**
 * One box, editable.
 *
 * The prop list is loaded whole rather than searched, because the catalogue is
 * under a hundred rows — a native select gets the OS picker on a phone and
 * costs no round trip, which beats a search box for something this small.
 */

export const metadata = { title: "Edit a box · PNY Inventory" };

export default async function EditBoxPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const [box, items] = await Promise.all([getBox(id), listItems({ type: "PROP", sort: "code" })]);
  if (!box) notFound();

  const props: PropOption[] = items.map((item) => ({
    id: item.id,
    code: item.code,
    name: item.name,
    totalQty: item.totalQty,
  }));

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 md:px-6 md:py-8">
      <Link
        href="/setup/boxes"
        className="mb-4 inline-flex min-h-11 items-center text-sm font-medium text-ink-soft hover:text-ink"
      >
        ← Boxes
      </Link>

      <header className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Box {box.label}</h1>
        <p className="mt-1 text-sm text-ink-soft">
          {box.eventName} · {formatDay(box.eventDate)}
        </p>
        <p className="text-sm text-ink-faint">
          {box.isCollected
            ? "Collected"
            : box.isPacked
              ? "Packed and ready"
              : "Not packed yet"}
        </p>
      </header>

      <EditBox box={box} props={props} />
    </div>
  );
}
