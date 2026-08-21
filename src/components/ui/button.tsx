import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

/**
 * The button.
 *
 * Distilled from the 82 inline `<button>`s this replaces, not from shadcn's
 * defaults — the sizes and variants below are the ones the app already used,
 * with the drift taken out.
 *
 * Two rules are baked in rather than left to call sites, because both were
 * being remembered by hand and both are load-bearing:
 *
 *   - **Every size clears 44 px** (NFR-03). `sm` is exactly 44, not 36 as
 *     shadcn ships — this app is used with cold hands, standing up, in a tent.
 *   - **Disabled looks disabled and refuses the pointer.** A visible blocking
 *     error disables the primary action, and a control that still looks
 *     pressable invites a tap that will fail.
 *
 * Hover is styling only, never the carrier of meaning: most of these are
 * touched, not hovered.
 */
export const buttonVariants = cva(
  "inline-flex items-center justify-center rounded-control font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60",
  {
    variants: {
      variant: {
        /** The one thing this screen is for. At most one per view. */
        primary: "bg-brand text-white hover:bg-brand-strong",
        /** Destructive and irreversible — reversal, retire, cancel a loan. */
        danger: "bg-danger text-white hover:bg-danger/90",
        /** The way out of a form. Never competes with the primary action. */
        outline: "border border-line bg-surface text-ink-soft hover:bg-surface-sunken",
        /** Outline, but the action it opens is destructive — "Deactivate". */
        outlineDanger: "border border-danger/40 text-danger hover:bg-danger-soft",
        /**
         * A real second action rather than an escape hatch — heavier border and
         * full-strength text, so it reads as a choice next to the primary.
         */
        secondary: "border border-line-strong bg-surface text-ink hover:bg-surface-sunken",
        /** Inline, text-only. Carries no box, so it needs no width. */
        ghost: "text-ink-soft hover:text-ink",
        /** Text-only, but destructive — "Retire", "Reverse this return". */
        ghostDanger: "text-danger hover:text-danger/80",
      },
      size: {
        /** 44 px — the floor, for secondary actions inside a row. */
        sm: "min-h-11 px-4 text-sm",
        /** 48 px — the default for anything in a form. */
        md: "min-h-12 px-5 text-base",
        /** 56 px — desk actions, hit at speed with a queue waiting. */
        lg: "min-h-14 px-5 text-base font-semibold",
      },
      /** Forms on a phone want full width; toolbar buttons do not. */
      block: { true: "w-full", false: "" },
    },
    defaultVariants: { variant: "primary", size: "md", block: false },
  },
);

export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof buttonVariants>;

export function Button({
  className,
  variant,
  size,
  block,
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      // Defaulted, because a bare <button> inside a <form> submits it, and that
      // has been an accidental submit more than once.
      type={type}
      className={cn(buttonVariants({ variant, size, block }), className)}
      {...props}
    />
  );
}
