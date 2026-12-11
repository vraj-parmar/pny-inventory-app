"use client";

import { useState } from "react";

import { CollectFlow } from "@/components/desk/collect-flow";
import { ResumeNotice } from "@/components/desk/resume-notice";
import type { FetchList } from "@/lib/services/collect";
import type { PersonDesk } from "@/lib/services/desk";

/**
 * Decides, on the client, between starting a collection and resuming one.
 *
 * The page used to make this choice on the server. Confirming revalidates the
 * page, and the re-rendered page found the collection the volunteer had just
 * opened, so it swapped <CollectFlow> for the "already open… never finished"
 * notice and threw away the fetch list mid-flow.
 *
 * Now the server always renders this component in the same place, and it
 * remembers whether THIS screen started the collection. React keeps a
 * component's state while the same type stays in the same position, so when
 * the revalidated page arrives, <CollectFlow> keeps its fetch list. Somebody
 * who walks up to a half-finished collection (this screen did not start it)
 * still gets the notice, which is the case it exists for.
 */
export function CollectDesk({
  open,
  initial,
  today,
}: {
  /** An unfinished collection for this person, if there is one. */
  open: FetchList | null;
  initial: PersonDesk;
  today: string;
}) {
  const [startedHere, setStartedHere] = useState(false);

  if (open && !startedHere) {
    return <ResumeNotice list={open} sid={initial.person.sid} />;
  }
  return <CollectFlow initial={initial} today={today} onStart={() => setStartedHere(true)} />;
}
