"use client";

import { useState } from "react";

import { ResumeReturnNotice } from "@/components/desk/resume-return-notice";
import { ReturnFlow } from "@/components/desk/return-flow";
import type { PersonDesk } from "@/lib/services/desk";
import type { ShelvingList } from "@/lib/services/returns";

/**
 * Decides, on the client, between taking a return and resuming one: the
 * return-side twin of CollectDesk (collect-desk.tsx explains why the choice
 * must not be made on the server). The server always renders this in the same
 * place, so when submitting revalidates the page, <ReturnFlow> keeps its
 * shelving list instead of being replaced by the "already open" notice for
 * the return it has just recorded.
 */
export function ReturnDesk({
  open,
  initial,
}: {
  /** An unfinished return for this person, if there is one. */
  open: ShelvingList | null;
  initial: PersonDesk;
}) {
  const [startedHere, setStartedHere] = useState(false);

  if (open && !startedHere) {
    return <ResumeReturnNotice list={open} sid={initial.person.sid} />;
  }
  return <ReturnFlow initial={initial} onStart={() => setStartedHere(true)} />;
}
