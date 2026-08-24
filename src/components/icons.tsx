import type { IconName } from "@/lib/nav";

/**
 * Inline icon set.
 *
 * Hand-rolled rather than a dependency: a dozen 24px glyphs is not worth an
 * icon library, and inlining keeps them in the server-rendered HTML with no
 * extra request — which matters on tent wifi.
 */

const PATHS: Record<IconName, React.ReactNode> = {
  // The front door is a SID box, so the glyph is a search, not a grid.
  dashboard: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="M16.5 16.5 21 21" />
    </>
  ),
  returns: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7v5l3.5 2" />
    </>
  ),
  eod: (
    <>
      <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-13Z" />
      <path d="m8.5 12 2.5 2.5L16 9.5" />
    </>
  ),
  inventory: (
    <>
      <path d="M3 8.5 12 4l9 4.5-9 4.5-9-4.5Z" />
      <path d="m3 13 9 4.5L21 13" />
    </>
  ),
  // An open crate with a tick — the box, and the counting of it.
  packing: (
    <>
      <path d="M4 8.5h16v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-11Z" />
      <path d="M3 5.5h18v3H3v-3Z" />
      <path d="m9 14 2.2 2.2L15.5 12" />
    </>
  ),
  admin: (
    <>
      <path d="M12 3.5 20 7v5.5c0 4.2-3.2 7.3-8 8.5-4.8-1.2-8-4.3-8-8.5V7l8-3.5Z" />
      <path d="m9.5 12 1.8 1.8 3.6-3.6" />
    </>
  ),
  users: (
    <>
      <circle cx="12" cy="8" r="3.2" />
      <path d="M5.5 19.5a6.5 6.5 0 0 1 13 0" />
    </>
  ),
  audit: (
    <>
      <path d="M6 3.5h8.5L19 8v12.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-16a1 1 0 0 1 1-1Z" />
      <path d="M14 3.5V8h4.5" />
      <path d="M8.5 13h7M8.5 16.5h4.5" />
    </>
  ),
};

export function Icon({
  name,
  className = "h-6 w-6",
}: {
  name: IconName;
  className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      {PATHS[name]}
    </svg>
  );
}
