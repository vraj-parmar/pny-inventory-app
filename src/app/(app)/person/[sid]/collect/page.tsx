import Link from "next/link";
import { notFound } from "next/navigation";

import { CollectFlow } from "@/components/desk/collect-flow";
import { ResumeNotice } from "@/components/desk/resume-notice";
import { getOpenCollectionFor } from "@/lib/services/collect";
import { getPersonDesk } from "@/lib/services/desk";
import { today } from "@/lib/dates";

/**
 * Collecting.
 *
 * `today` is computed once here, on the SERVER, and passed down. Two volunteers
 * standing together must see the same dates — a phone set to another timezone
 * must not produce a different default from the desk beside it.
 */

export const metadata = { title: "Collect · PNY Inventory" };

export default async function CollectPage({ params }: { params: Promise<{ sid: string }> }) {
  const { sid } = await params;
  const decoded = decodeURIComponent(sid);

  const desk = await getPersonDesk(decoded);
  if (!desk) notFound();

  /**
   * An unfinished collection takes priority over starting a new one. It is
   * already holding this person's box, so a second collection would offer them
   * nothing and leave the first stuck with no screen admitting it exists.
   */
  const open = await getOpenCollectionFor(desk.person.id);

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 md:px-6 md:py-8">
      <Link href={`/person/${encodeURIComponent(desk.person.sid)}`} className="text-sm font-medium text-brand">
        ← Back
      </Link>

      <header className="mb-5 mt-3">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Collect</h1>
        <p className="tabular mt-1 text-sm text-ink-soft">
          {desk.person.firstName} {desk.person.surname} · SID {desk.person.sid}
        </p>
      </header>

      {open ? (
        <ResumeNotice list={open} sid={desk.person.sid} />
      ) : (
        <CollectFlow initial={desk} today={today()} />
      )}
    </div>
  );
}
