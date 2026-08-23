"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { FetchListView } from "@/components/desk/fetch-list";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { FetchList } from "@/lib/services/collect";

/**
 * There is already a collection open for this person.
 *
 * It holds stock and a box from the moment it was confirmed, so starting a
 * second one would offer them nothing and leave the first stranded. The
 * volunteer is shown what it is and given the only two honest choices: carry on
 * with it, or cancel it and put everything back.
 *
 * Deliberately NOT auto-resumed. Somebody who tapped Collect expecting a fresh
 * start should be told why they got a half-finished list instead, or the app
 * looks like it has invented one.
 */
export function ResumeNotice({ list, sid }: { list: FetchList; sid: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  if (open) {
    return (
      <FetchListView
        list={list}
        onDone={() => router.push("/")}
        onCancelled={() => router.push(`/person/${encodeURIComponent(sid)}`)}
      />
    );
  }

  const started = new Date(list.createdAt);

  return (
    <Card tone="warn">
      <h2 className="text-base font-semibold text-ink">
        A collection is already open for them
      </h2>
      <p className="mt-1 text-sm text-ink-soft">
        Started at{" "}
        {started.toLocaleTimeString("en-GB", {
          hour: "2-digit",
          minute: "2-digit",
          timeZone: "Europe/Paris",
        })}{" "}
        and never finished. It is holding {list.totalUnits} unit
        {list.totalUnits === 1 ? "" : "s"} across {list.groups.length} stop
        {list.groups.length === 1 ? "" : "s"}, so nothing in it can be collected
        again until this is settled.
      </p>

      <ul className="mt-3 space-y-1 text-sm text-ink">
        {list.groups.map((group) => (
          <li key={group.boxId ?? "loose"} className="font-medium">
            {group.boxId ? `Box ${group.boxLabel}` : "Costumes and extras"} ·{" "}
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
