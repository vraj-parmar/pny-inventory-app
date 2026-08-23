"use client";

import Link from "next/link";
import { createContext, useContext, useState } from "react";

import { PhoneCheck } from "@/components/desk/phone-check";

/**
 * The contact check, and the two doors it gates.
 *
 * These are one mechanism in two places on the screen: the check sits directly
 * under the name, where a volunteer reads it out while the person is still
 * saying hello, and the buttons sit at the bottom where the decision is made.
 * A context carries the answer between them so the page in between can stay a
 * server component.
 *
 * THE CHECK GATES BOTH DOORS, and it is asked once per visit. The volunteer has
 * the person in front of them exactly once; asking "is this number right?"
 * belongs at that moment, not twice for somebody who is both collecting and
 * returning.
 *
 * A wrong number is an item nobody can chase — everything the overdue list can
 * do ends at a phone call — so nothing leaves and nothing comes back until it
 * has been dealt with.
 */

const Checked = createContext<{ confirmed: boolean; confirm: () => void } | null>(null);

function useChecked() {
  const value = useContext(Checked);
  if (!value) throw new Error("PhoneGate parts must sit inside <PhoneGate>");
  return value;
}

export function PhoneGate({ children }: { children: React.ReactNode }) {
  const [confirmed, setConfirmed] = useState(false);
  return (
    <Checked.Provider value={{ confirmed, confirm: () => setConfirmed(true) }}>
      {children}
    </Checked.Provider>
  );
}

export function PhoneGateCheck({
  sid,
  firstName,
  phone,
}: {
  sid: string;
  firstName: string;
  phone: string | null;
}) {
  const { confirmed, confirm } = useChecked();
  return (
    <div className="mb-5">
      <PhoneCheck
        sid={sid}
        firstName={firstName}
        phone={phone}
        confirmed={confirmed}
        onConfirmed={confirm}
      />
    </div>
  );
}

/**
 * The buttons are rendered DISABLED rather than hidden. A volunteer who cannot
 * find Collect will hunt for it; one who can see it greyed out beside the
 * reason reads the reason.
 */
export function PhoneGateActions({
  sid,
  dueCount,
  heldUnits,
}: {
  sid: string;
  dueCount: number;
  heldUnits: number;
}) {
  const { confirmed } = useChecked();
  const href = (suffix: string) => `/person/${encodeURIComponent(sid)}/${suffix}`;
  const collectLabel = dueCount > 0 ? "Collect" : "Collect something anyway";
  const returnLabel = `Return ${heldUnits} item${heldUnits === 1 ? "" : "s"}`;

  if (!confirmed) {
    return (
      <div className="mt-6 space-y-3">
        <p className="text-center text-sm text-ink-soft">
          Check their number at the top before collecting or returning.
        </p>
        <Blocked tone="brand">{collectLabel}</Blocked>
        {heldUnits > 0 && <Blocked tone="ok">{returnLabel}</Blocked>}
      </div>
    );
  }

  return (
    <div className="mt-6 space-y-3">
      <Link
        href={href("collect")}
        className="flex min-h-14 w-full items-center justify-center rounded-control bg-brand px-5 text-base font-semibold text-white"
      >
        {collectLabel}
      </Link>
      {heldUnits > 0 && (
        <Link
          href={href("return")}
          className="flex min-h-14 w-full items-center justify-center rounded-control bg-ok px-5 text-base font-semibold text-white"
        >
          {returnLabel}
        </Link>
      )}
    </div>
  );
}

function Blocked({ tone, children }: { tone: "brand" | "ok"; children: React.ReactNode }) {
  return (
    <span
      aria-disabled="true"
      className={`flex min-h-14 w-full cursor-not-allowed items-center justify-center rounded-control px-5 text-base font-semibold text-white opacity-50 ${
        tone === "brand" ? "bg-brand" : "bg-ok"
      }`}
    >
      {children}
    </span>
  );
}
