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
export function OfflineBanner() {
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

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
