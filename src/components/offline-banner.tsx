"use client";

import { useEffect, useState } from "react";

/**
 * Connectivity banner (NFR-04).
 *
 * The app is online-only by design: an offline write queue over shared stock
 * means sync conflicts and overselling. The requirement that follows is that
 * losing connectivity must be LOUD.
 *
 * The worst outcome this exists to prevent is a volunteer believing a check-out
 * succeeded when it did not, so this is a persistent banner rather than a toast
 * — it stays until connectivity returns, and points at the paper fallback in
 * the runbook.
 */
/**
 * Are we online?
 *
 * Starts `true` and corrects on mount, because the server cannot know and
 * rendering the whole app as broken for one frame is worse than the rare
 * opposite. Screens that WRITE use this to disable their controls — the banner
 * says the connection is gone, and a live button beside that message invites a
 * tap that cannot land.
 */
export function useOnline(): boolean {
  const [online, setOnline] = useState(true);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  return online;
}

export function OfflineBanner() {
  const offline = !useOnline();

  if (!offline) return null;

  return (
    <div
      role="alert"
      aria-live="assertive"
      className="sticky top-0 z-50 border-b border-danger/30 bg-danger px-4 py-2.5 text-center text-sm font-semibold text-white"
    >
      No connection — nothing you submit will be saved. Record on paper and enter
      it when the connection returns.
    </div>
  );
}
