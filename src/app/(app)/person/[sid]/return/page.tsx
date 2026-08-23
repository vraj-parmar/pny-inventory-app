import Link from "next/link";
import { notFound } from "next/navigation";

import { ResumeReturnNotice } from "@/components/desk/resume-return-notice";
import { ReturnFlow } from "@/components/desk/return-flow";
import { getPersonDesk } from "@/lib/services/desk";
import { getOpenReturnFor } from "@/lib/services/returns";

export const metadata = { title: "Return · PNY Inventory" };

export default async function ReturnPage({ params }: { params: Promise<{ sid: string }> }) {
  const { sid } = await params;
  const desk = await getPersonDesk(decodeURIComponent(sid));
  if (!desk) notFound();

  /**
   * An unfinished return takes priority. The loan was settled the moment it was
   * submitted, so a second return would let the same units be handed back
   * twice while the first sits with items still on a table.
   */
  const open = await getOpenReturnFor(desk.person.id);

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 md:px-6 md:py-8">
      <Link
        href={`/person/${encodeURIComponent(desk.person.sid)}`}
        className="text-sm font-medium text-brand"
      >
        ← Back
      </Link>

      <header className="mb-5 mt-3">
        <h1 className="text-2xl font-semibold tracking-tight text-ink">Return</h1>
        <p className="tabular mt-1 text-sm text-ink-soft">
          {desk.person.firstName} {desk.person.surname} · SID {desk.person.sid}
        </p>
      </header>

      {open ? (
        <ResumeReturnNotice list={open} sid={desk.person.sid} />
      ) : (
        <ReturnFlow initial={desk} />
      )}
    </div>
  );
}
