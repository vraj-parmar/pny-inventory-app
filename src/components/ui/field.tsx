import { cn } from "@/lib/utils";

/**
 * A labelled form control, with its hint and its error.
 *
 * This replaces three near-identical local `Field`s (user admin, item form,
 * temporary people) that had already drifted apart — one grew a `compact`
 * variant, another lost `optional`, and the spacing between them differed by a
 * quarter of a rem. This is their union.
 *
 * The whole thing is a `<label>` wrapping the control, so the label text, the
 * hint and the error are all in the accessible name and the tap target covers
 * the lot. That is why children are `<span>`s: a `<div>` inside a `<label>` is
 * invalid, and it renders fine right up until it does not.
 *
 * The error carries `role="alert"` so it is announced when it appears, and it
 * is styled with weight as well as colour — colour is never the sole carrier of
 * meaning (NFR-10).
 */
export function Field({
  label,
  children,
  error,
  hint,
  optional,
  compact,
  className,
}: {
  label: string;
  children: React.ReactNode;
  error?: string[] | undefined;
  hint?: string;
  optional?: boolean;
  compact?: boolean;
  className?: string;
}) {
  return (
    <label className={cn("block", className)}>
      <span className={cn("block font-medium text-ink", compact ? "text-xs" : "text-sm")}>
        {label}
        {optional && <span className="ml-1 text-ink-faint">(optional)</span>}
      </span>
      {hint && <span className="mt-0.5 block text-sm text-ink-soft">{hint}</span>}
      <span className="mt-1.5 block">{children}</span>
      {error && error.length > 0 && (
        <span role="alert" className="mt-1 block text-sm font-medium text-danger">
          {error.join(". ")}
        </span>
      )}
    </label>
  );
}
