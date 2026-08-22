import { PageSkeleton } from "@/components/page-skeleton";

/**
 * Loading state for the dashboard, and the fallback for any nested route that
 * does not define its own.
 *
 * This is what makes navigation feel instant: without it, App Router blocks on
 * the server with the PREVIOUS page still on screen — no spinner, no change.
 * At this app's latency that reads as broken rather than slow, and a volunteer
 * taps again.
 *
 * Shaped as tiles because that is the dashboard. Sections whose body is a list
 * define their own alongside their `page.tsx`.
 */
export default function Loading() {
  return <PageSkeleton tiles={6} rows={0} />;
}
