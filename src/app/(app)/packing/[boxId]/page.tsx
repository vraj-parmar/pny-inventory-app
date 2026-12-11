import Link from "next/link";
import { notFound } from "next/navigation";

import { PackBox } from "@/components/packing/pack-box";
import { getBoxToPack } from "@/lib/services/packing";
import { formatDay } from "@/lib/dates";

/**
 * One box, open for counting.
 *
 * The header answers the question a packer actually has when they pick a crate
 * up — whose is this, and for which day — before any of the counting starts.
 */

export const metadata = { title: "Pack a box · PNY Inventory" };

export default async function PackBoxPage({
  params,
}: {
  params: Promise<{ boxId: string }>;
}) {
  const { boxId } = await params;
  const box = await getBoxToPack(boxId);
  if (!box) notFound();

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 md:px-6 md:py-8">
      <Link
        href="/packing"
        className="mb-4 inline-flex min-h-11 items-center text-sm font-medium text-ink-soft hover:text-ink"
      >
        ← Packing
      </Link>

      <header className="mb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Box {box.label}</h1>
        <p className="mt-1 text-sm text-ink-soft">
          {box.groupName ? `${box.groupName} · ` : ""}
          {box.leadName} · SID {box.leadSid}
        </p>
        <p className="text-sm text-ink-faint">
          {box.eventName} · {formatDay(box.eventDate)}
        </p>
      </header>

      <PackBox box={box} />
    </div>
  );
}
