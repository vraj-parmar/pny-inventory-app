import type { StockStatus } from "@/lib/quantities";
import { STOCK_STATUS_LABEL } from "@/lib/quantities";

/**
 * Status chip (docs/spec/14-ui-and-navigation.md).
 *
 * ALWAYS carries text, never colour alone — colour is not the sole carrier of
 * meaning (NFR-10), and this app is read outdoors in daylight by people who may
 * be colour-blind or squinting.
 */

export type ChipTone = "neutral" | "ok" | "warn" | "danger" | "info";

const TONES: Record<ChipTone, string> = {
  neutral: "bg-surface-sunken text-ink-soft border-line",
  ok: "bg-ok-soft text-ok border-ok/30",
  warn: "bg-warn-soft text-warn border-warn/30",
  danger: "bg-danger-soft text-danger border-danger/30",
  info: "bg-info-soft text-info border-info/30",
};

export function Chip({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: ChipTone;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}

const STOCK_TONES: Record<StockStatus, ChipTone> = {
  AVAILABLE: "ok",
  SOME_OUT: "info",
  ALL_OUT: "warn",
  NONE: "neutral",
};

export function StockStatusChip({ status }: { status: StockStatus }) {
  return <Chip tone={STOCK_TONES[status]}>{STOCK_STATUS_LABEL[status]}</Chip>;
}
