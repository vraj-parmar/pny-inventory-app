import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

/**
 * The two container shapes this app actually uses: a plain card, and a tinted
 * callout that says something about state.
 *
 * **Every class below is written out in full, on purpose.** Tailwind generates
 * utilities by scanning source text, so a composed name like
 * `bg-${tone}-soft` produces no rule at all — and a missing `bg-*` rule does
 * not fall back to something safe, it renders the element with no background.
 * That is how you get a white-on-white panel that is present, clickable and
 * invisible. It has cost an hour here before. Keep the strings literal.
 */
export const cardVariants = cva("rounded-card border", {
  variants: {
    tone: {
      plain: "border-line bg-surface",
      danger: "border-danger/30 bg-danger-soft",
      warn: "border-warn/30 bg-warn-soft",
      ok: "border-ok/30 bg-ok-soft",
      brand: "border-brand/30 bg-brand-soft",
      info: "border-info/30 bg-info-soft",
    },
    padding: { none: "", sm: "p-4", md: "p-5" },
  },
  defaultVariants: { tone: "plain", padding: "md" },
});

export type CardProps = React.HTMLAttributes<HTMLDivElement> &
  VariantProps<typeof cardVariants>;

export function Card({ className, tone, padding, ...props }: CardProps) {
  return <div className={cn(cardVariants({ tone, padding }), className)} {...props} />;
}

/**
 * The same tinting at control size — an inline message under a field or above
 * a form, rather than a panel in its own right.
 *
 * `role="alert"` is the default because that is what these are nearly always
 * for. Pass `role={undefined}` for one that is merely informational, so a
 * screen reader is not interrupted by a hint.
 */
export type NoticeProps = React.HTMLAttributes<HTMLDivElement> &
  VariantProps<typeof noticeVariants>;

export const noticeVariants = cva("rounded-control border p-3 text-sm", {
  variants: {
    tone: {
      danger: "border-danger/30 bg-danger-soft text-danger",
      warn: "border-warn/30 bg-warn-soft text-warn",
      ok: "border-ok/30 bg-ok-soft text-ok",
      brand: "border-brand/30 bg-brand-soft text-ink",
      info: "border-info/30 bg-info-soft text-info",
    },
  },
  defaultVariants: { tone: "danger" },
});

export function Notice({ className, tone, role = "alert", ...props }: NoticeProps) {
  return <div role={role} className={cn(noticeVariants({ tone }), className)} {...props} />;
}
