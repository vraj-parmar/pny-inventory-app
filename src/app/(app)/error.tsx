"use client";

import { useEffect } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

/**
 * Route-level error boundary for the authenticated app (NFR-11).
 *
 * Without this, a throw in any page unmounts the whole tree and the volunteer
 * gets a blank screen mid-transaction with no way back.
 *
 * `reset()` re-runs the segment, which is the right first move here: most
 * failures at this desk are a dropped connection on tent wifi, and retrying
 * fixes them without losing the page. The second action is a way out, because
 * a retry that keeps failing must not be the only option.
 *
 * `error.message` is safe to show: Next.js replaces server error messages with
 * a generic string plus a digest in production, so nothing internal — and no
 * personal data — reaches the screen.
 */
export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Console only. Never a logging service: an error here can carry a SID, and
    // contact details must not leave the building (docs/invariants.md, invariant 16).
    console.error(error);
  }, [error]);

  return (
    <div className="mx-auto max-w-2xl px-4 py-10 md:px-6">
      <Card tone="danger" role="alert">
        <h1 className="text-base font-semibold text-danger">
          This page could not be loaded
        </h1>
        <p className="mt-2 text-sm text-ink">
          Nothing was saved or changed. If you were part-way through a check-out
          or a return, it has not been recorded — start it again.
        </p>
        {error.digest && (
          <p className="tabular mt-2 font-mono text-xs text-ink-faint">
            Reference: {error.digest}
          </p>
        )}

        <div className="mt-5 flex flex-wrap gap-3">
          <Button onClick={reset}>Try again</Button>
          <Button
            variant="outline"
            onClick={() => {
              window.location.href = "/";
            }}
          >
            Back to the dashboard
          </Button>
        </div>
      </Card>
    </div>
  );
}
