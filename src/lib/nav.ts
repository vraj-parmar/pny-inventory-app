import type { Capability, CapabilityHolder } from "@/lib/capabilities";
import { hasCapability } from "@/lib/capabilities";

/**
 * Navigation, derived from the capability matrix (docs/14-ui-and-navigation.md).
 *
 * An absent capability produces an ABSENT nav entry, never a disabled one.
 * Showing someone a greyed-out "Audit" tab tells them it exists.
 *
 * This is presentation only. Every destination re-checks its capability
 * server-side — the nav being right is convenience, not security.
 */

export type IconName =
  | "dashboard"
  | "checkout"
  | "checkin"
  | "returns"
  | "eod"
  | "inventory"
  | "transit"
  | "receiving"
  | "groups"
  | "admin"
  | "users"
  | "exports"
  | "audit";

export interface NavItem {
  href: string;
  label: string;
  /** Bottom-nav label — must survive a 320px-wide screen. */
  shortLabel: string;
  capability: Capability;
  icon: IconName;
  /** Candidate for the mobile bottom bar. */
  primary?: boolean;
}

export const NAV_ITEMS: readonly NavItem[] = [
  { href: "/", label: "Dashboard", shortLabel: "Home", capability: "dashboard.view", icon: "dashboard", primary: true },
  { href: "/desk/check-out", label: "Check Out", shortLabel: "Out", capability: "desk.checkout", icon: "checkout", primary: true },
  { href: "/desk/check-in", label: "Check In", shortLabel: "In", capability: "desk.checkin", icon: "checkin", primary: true },
  { href: "/returns", label: "Returns due", shortLabel: "Returns", capability: "overdue.view", icon: "returns", primary: true },
  { href: "/eod", label: "End-of-day checks", shortLabel: "EoD", capability: "eod.verify", icon: "eod" },
  { href: "/inventory", label: "Inventory", shortLabel: "Items", capability: "item.view", icon: "inventory" },
  { href: "/transit", label: "Transit & receiving", shortLabel: "Transit", capability: "transit.view", icon: "receiving" },
  { href: "/groups", label: "Groups", shortLabel: "Groups", capability: "group.manage", icon: "groups" },
  { href: "/admin", label: "Admin", shortLabel: "Admin", capability: "item.manage", icon: "admin" },
  { href: "/admin/users", label: "Users", shortLabel: "Users", capability: "user.manage", icon: "users" },
  // item.view is the lowest bar any export needs, so every role that can export
  // something sees the tab; the page itself lists only what they can produce.
  { href: "/exports", label: "Exports", shortLabel: "Export", capability: "item.view", icon: "exports" },
  // Not just capability-gated: the route itself 404s for non-auditors (FR-93).
  { href: "/audit", label: "Audit", shortLabel: "Audit", capability: "audit.view", icon: "audit" },
];

/** Maximum bottom-nav destinations before "More" takes the last slot. */
const BOTTOM_NAV_SLOTS = 4;

export function visibleNavItems(user: CapabilityHolder): NavItem[] {
  return NAV_ITEMS.filter((item) => hasCapability(user, item.capability));
}

/**
 * Splits navigation for mobile: a few thumb-reachable destinations, the rest
 * behind "More".
 *
 * Everything a role can reach stays reachable — `overflow` is the remainder,
 * never a subset.
 */
export function splitForBottomNav(items: NavItem[]): {
  bar: NavItem[];
  overflow: NavItem[];
} {
  const primary = items.filter((item) => item.primary);
  const rest = items.filter((item) => !item.primary);

  // A role with few destinations (e.g. logistics) should not get a "More" menu
  // holding one item — promote until the bar is full.
  const bar = [...primary];
  while (bar.length < BOTTOM_NAV_SLOTS && rest.length > 0) {
    const next = rest.shift();
    if (next) bar.push(next);
  }

  return { bar: bar.slice(0, BOTTOM_NAV_SLOTS), overflow: rest };
}

/** Active-state matching. "/" must not light up for every route. */
export function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
