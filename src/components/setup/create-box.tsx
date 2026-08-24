"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { createBoxAction } from "@/app/(app)/setup/allocation-actions";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";

/**
 * Creating a box.
 *
 * Behind a disclosure, because the list is what this page is FOR and a form
 * permanently open above it pushes the boxes off the screen on a phone.
 *
 * It asks only what a box cannot exist without — the day, a label and a lead —
 * and then goes straight to the editor, because a new box is empty and the
 * contents are the actual work. Asking for contents here would mean a form that
 * grows without limit before anything has been saved.
 */
export function CreateBox({ events }: { events: Array<{ id: string; name: string }> }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const [eventId, setEventId] = useState(events[0]?.id ?? "");
  const [label, setLabel] = useState("");
  const [leadSid, setLeadSid] = useState("");
  const [groupName, setGroupName] = useState("");

  function submit() {
    setError(null);
    startTransition(async () => {
      const result = await createBoxAction({
        eventId,
        label: label.trim(),
        leadSid: leadSid.trim(),
        ...(groupName.trim() ? { groupName: groupName.trim() } : {}),
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      // Straight to the contents, which is the rest of the job.
      router.push(`/setup/boxes/${result.data.boxId}`);
    });
  }

  if (!open) {
    return (
      <div className="mb-5">
        <Button variant="secondary" size="md" block onClick={() => setOpen(true)}>
          Create a box
        </Button>
      </div>
    );
  }

  const ready = eventId !== "" && label.trim() !== "" && leadSid.trim() !== "";

  return (
    <div className="mb-5 space-y-3 rounded-card border border-line bg-surface p-4">
      <h2 className="text-base font-semibold text-ink">Create a box</h2>

      <label className="block">
        <span className="mb-1 block text-sm font-medium text-ink-soft">Day</span>
        <Select value={eventId} onChange={(e) => setEventId(e.target.value)}>
          {events.map((event) => (
            <option key={event.id} value={event.id}>
              {event.name}
            </option>
          ))}
        </Select>
      </label>

      <label className="block">
        <span className="mb-1 block text-sm font-medium text-ink-soft">Box number</span>
        <Input
          value={label}
          onChange={(e) => {
            setLabel(e.target.value);
            // Clear the block the moment the thing that caused it changes.
            setError(null);
          }}
          placeholder="12"
          className="tabular"
        />
      </label>

      <label className="block">
        <span className="mb-1 block text-sm font-medium text-ink-soft">Group lead SID</span>
        <Input
          value={leadSid}
          onChange={(e) => {
            setLeadSid(e.target.value);
            setError(null);
          }}
          inputMode="numeric"
          placeholder="99026"
          className="tabular"
        />
      </label>

      <label className="block">
        <span className="mb-1 block text-sm font-medium text-ink-soft">
          Group name <span className="text-ink-faint">— optional</span>
        </span>
        <Input
          value={groupName}
          onChange={(e) => setGroupName(e.target.value)}
          placeholder="Shehnai Players"
        />
      </label>

      {error && <Notice tone="danger">{error}</Notice>}

      <div className="flex gap-2">
        {/* A visible blocking error disables the primary action. */}
        <Button size="md" disabled={!ready || pending || error !== null} onClick={submit}>
          {pending ? "Creating…" : "Create and add contents"}
        </Button>
        <Button variant="outline" size="md" disabled={pending} onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
