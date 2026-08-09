import Link from "next/link";

/**
 * Dashboard stat tile (docs/14-ui-and-navigation.md).
 *
 * Every figure is a LINK to the filtered detail behind it (FR-102). A number
 * nobody can drill into is a number nobody can act on, so `href` is required
 * rather than optional.
 *
 * `tone` pairs with the label text — colour is never the sole carrier of
 * meaning (NFR-10).
 */

export type StatTone = "neutral" | "ok" | "warn" | "danger";

const TONES: Record<StatTone, { value: string; ring: string }> = {
  neutral: { value: "text-ink", ring: "border-line" },
  ok: { value: "text-ok", ring: "border-ok/30" },
  warn: { value: "text-warn", ring: "border-warn/40" },
  danger: { value: "text-danger", ring: "border-danger/40" },
};

export function StatTile({
  label,
  value,
  hint,
  href,
  tone = "neutral",
}: {
  label: string;
  value: number | string;
  hint?: string;
  href: string;
  tone?: StatTone;
}) {
  const styles = TONES[tone];

  return (
    <Link
      href={href}
      className={`flex min-h-24 flex-col justify-between rounded-[--radius-card] border bg-surface p-4 transition-colors hover:bg-surface-sunken ${styles.ring}`}
    >
      <span className="text-xs font-medium text-ink-soft">{label}</span>
      <span className={`tabular text-3xl font-semibold leading-none ${styles.value}`}>
        {value}
      </span>
      {hint && <span className="text-xs text-ink-faint">{hint}</span>}
    </Link>
  );
}

export function StatGrid({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{children}</div>
  );
}
