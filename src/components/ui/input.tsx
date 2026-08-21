import { cn } from "@/lib/utils";

/**
 * Text, number, textarea and select — one control, three tags.
 *
 * The 75 inline inputs this replaces were the same control with drifted
 * padding: `px-2.5`, `px-3`, `px-3.5` and `px-4` all appeared, along with both
 * `min-h-11` and `min-h-12`. Nobody chose that; it accumulated.
 *
 * **`text-base` is not a style choice.** Anything below 16 px makes iOS Safari
 * zoom the page when the field takes focus, which at the desk means a volunteer
 * loses the layout mid-transaction and has to pinch back out. Do not shrink it,
 * on any screen, for any density.
 *
 * `aria-invalid` drives the error styling rather than a prop, so a field marked
 * invalid for assistive tech always looks invalid too — the two cannot drift.
 */
export const controlClass =
  "min-h-12 w-full rounded-control border border-line bg-surface px-3.5 text-base text-ink placeholder:text-ink-faint disabled:cursor-not-allowed disabled:opacity-60 aria-[invalid=true]:border-danger";

export function Input({ className, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(controlClass, className)} {...props} />;
}

export function Textarea({
  className,
  rows = 3,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  // Padding, not a line-height trick: a textarea's first line otherwise sits
  // hard against the top border while a single-line input's is centred.
  return <textarea rows={rows} className={cn(controlClass, "py-3", className)} {...props} />;
}

export function Select({
  className,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  /**
   * The NATIVE select, deliberately.
   *
   * A custom listbox is the single most common way to break a form on a phone.
   * The native control gets the platform's own wheel picker, works without
   * JavaScript, and is already accessible. Nothing here needs a portal.
   */
  return <select className={cn(controlClass, className)} {...props} />;
}
