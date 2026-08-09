import Link from "next/link";

/**
 * Empty and error states (NFR-11).
 *
 * Every list defines these. An empty state says what would appear here and what
 * to do next; it is never a blank panel. An error says what failed and offers a
 * way forward; it is never a bare "Something went wrong".
 */

export function EmptyState({
  title,
  detail,
  action,
}: {
  title: string;
  detail?: string;
  action?: { href: string; label: string };
}) {
  return (
    <div className="rounded-[--radius-card] border border-dashed border-line-strong bg-surface px-6 py-12 text-center">
      <p className="text-sm font-semibold text-ink">{title}</p>
      {detail && (
        <p className="mx-auto mt-1.5 max-w-sm text-sm text-ink-soft">{detail}</p>
      )}
      {action && (
        <Link
          href={action.href}
          className="mt-4 inline-flex min-h-11 items-center rounded-[--radius-control] bg-brand px-4 text-sm font-medium text-white"
        >
          {action.label}
        </Link>
      )}
    </div>
  );
}

export function ErrorState({
  title = "Could not load this",
  detail,
}: {
  title?: string;
  detail?: string;
}) {
  return (
    <div
      role="alert"
      className="rounded-[--radius-card] border border-danger/30 bg-danger-soft px-6 py-8 text-center"
    >
      <p className="text-sm font-semibold text-danger">{title}</p>
      {detail && <p className="mt-1.5 text-sm text-ink-soft">{detail}</p>}
    </div>
  );
}

/** Matches the real row layout so nothing shifts when data arrives. */
export function ListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <ul className="space-y-2" aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <li
          key={index}
          className="h-[4.5rem] animate-pulse rounded-[--radius-card] border border-line bg-surface"
        />
      ))}
    </ul>
  );
}
