import type { IconName } from "@/lib/nav";

/**
 * Inline icon set.
 *
 * Hand-rolled rather than a dependency: a dozen 24px glyphs is not worth an
 * icon library, and inlining keeps them in the server-rendered HTML with no
 * extra request — which matters on tent wifi.
 */

const PATHS: Record<IconName, React.ReactNode> = {
  dashboard: (
    <>
      <rect x="3" y="3" width="7" height="9" rx="1.5" />
      <rect x="14" y="3" width="7" height="5" rx="1.5" />
      <rect x="14" y="12" width="7" height="9" rx="1.5" />
      <rect x="3" y="16" width="7" height="5" rx="1.5" />
    </>
  ),
  checkout: (
    <>
      <path d="M4 7h11l2 5v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7Z" />
      <path d="M9 11h4" />
      <path d="M17 4h4m-2-2v4" />
    </>
  ),
  checkin: (
    <>
      <path d="M4 7h11l2 5v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7Z" />
      <path d="M9 11h4" />
      <path d="M17 4h4" />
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
  transit: (
    <>
      <path d="M2 16V9a1 1 0 0 1 1-1h10v8" />
      <path d="M13 11h4l3 3v2h-7" />
      <circle cx="7" cy="17" r="1.8" />
      <circle cx="17" cy="17" r="1.8" />
    </>
  ),
  receiving: (
    <>
      <path d="M4 9h16v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V9Z" />
      <path d="M3 5.5A1.5 1.5 0 0 1 4.5 4h15A1.5 1.5 0 0 1 21 5.5V9H3V5.5Z" />
      <path d="M10 13h4" />
    </>
  ),
  groups: (
    <>
      <circle cx="9" cy="8" r="3" />
      <path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
      <path d="M16 6.2a3 3 0 0 1 0 5.6" />
      <path d="M17.5 19a5.5 5.5 0 0 0-2-4.2" />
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
  exports: (
    <>
      <path d="M12 3.5v11" />
      <path d="M8 10.5 12 14.5l4-4" />
      <path d="M4.5 15.5v3a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-3" />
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
