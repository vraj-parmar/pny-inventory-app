import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";

/**
 * 404 (NFR-11).
 *
 * Reached two ways, and the copy has to serve both: a mistyped URL, and a
 * `notFound()` from a page whose record is genuinely absent — or is out of the
 * viewer's gender scope, which returns the same answer on purpose so that
 * "exists but not yours" cannot be told from "does not exist"
 * (docs/invariants.md, invariant 17).
 *
 * So this must never say "you do not have access to this", however helpful
 * that would be. It says the thing is not here, and offers the way back.
 */
export const metadata = { title: "Not found · PNY Inventory" };

export default function NotFound() {
  return (
    <div className="mx-auto flex min-h-dvh max-w-lg flex-col items-center justify-center px-6 text-center">
      <p className="tabular font-mono text-sm text-ink-faint">404</p>
      <h1 className="mt-2 text-xl font-semibold text-ink">
        This page is not here
      </h1>
      <p className="mt-2 text-sm text-ink-soft">
        The link may be wrong, or whatever it pointed at may have been removed.
      </p>
      <Link href="/" className={`${buttonVariants()} mt-6`}>
        Back to the dashboard
      </Link>
    </div>
  );
}
