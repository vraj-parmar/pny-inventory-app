import type { LocationParts } from "@/lib/location";
import { composeLocation, isLocationIncomplete } from "@/lib/location";

/**
 * The ONLY component permitted to render a storage location.
 *
 * It carries a rule, not styling: the display string is composed here from
 * three columns and never read from a stored field (D10). It also makes a
 * missing location VISIBLE rather than silently blank — an item nobody can find
 * is a real problem the volunteer needs to see, and blank text would send them
 * wandering the tent.
 */
export function LocationLabel({
  parts,
  className = "",
  showWarning = true,
}: {
  parts: LocationParts;
  className?: string;
  showWarning?: boolean;
}) {
  const composed = composeLocation(parts);

  if (composed === null) {
    return (
      <span className={`text-sm font-medium text-warn ${className}`}>
        Location not set
      </span>
    );
  }

  const incomplete = isLocationIncomplete(parts);

  return (
    <span
      className={`text-sm ${incomplete && showWarning ? "text-warn" : "text-ink-soft"} ${className}`}
    >
      {composed}
      {incomplete && showWarning && (
        <span className="ml-1 text-xs font-medium">(incomplete)</span>
      )}
    </span>
  );
}
