"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { ShelvingListView } from "@/components/desk/shelving-list";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { ShelvingList } from "@/lib/services/returns";

/**
 * There is already a return open for this person.
 *
 * The loan was settled the moment it was submitted, so starting a second one
 * would let the same units be handed back twice while the first sits with
 * items still on a table. Shown rather than auto-resumed: somebody who tapped
 * Return expecting a fresh start should be told why they got a half-finished
 * list instead.
 */
export function ResumeReturnNotice({ list, sid }: { list: ShelvingList; sid: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  if (open) {
    return (
      <ShelvingListView
        list={list}
        onDone={() => router.push("/")}
        onCancelled={() => router.push(`/person/${encodeURIComponent(sid)}`)}
      />
    );
  }

  const started = new Date(list.createdAt);

  return (
    <Card tone="warn">
      <h2 className="text-base font-semibold text-ink">A return is already open for them</h2>
      <p className="mt-1 text-sm text-ink-soft">
        Started at{" "}
        {started.toLocaleTimeString("en-GB", {
          hour: "2-digit",
          minute: "2-digit",
          timeZone: "Europe/Paris",
        })}{" "}
        and never finished. The loan is already settled for {list.totalUnits} unit
        {list.totalUnits === 1 ? "" : "s"}, so those items are off their name whether
        or not they reached a shelf.
      </p>

      <ul className="mt-3 space-y-1 text-sm text-ink">
        {list.groups.map((group) => (
          <li key={group.boxId ?? "loose"} className="font-medium">
            {group.boxId ? `Box ${group.boxLabel}` : "Costumes and loose items"} ·{" "}
            {group.lines.length} item{group.lines.length === 1 ? "" : "s"}
          </li>
        ))}
      </ul>

      <div className="mt-4">
        <Button block onClick={() => setOpen(true)}>
          Open it
        </Button>
      </div>
    </Card>
  );
}
