import type { Capability, CapabilityHolder } from "@/lib/capabilities";
import { hasCapability } from "@/lib/capabilities";

/**
 * Navigation, derived from the capability matrix (docs/spec/14-ui-and-navigation.md).
 *
 * An absent capability produces an ABSENT nav entry, never a disabled one.
 * Showing someone a greyed-out "Audit" tab tells them it exists.
 *
 * This is presentation only. Every destination re-checks its capability
 * server-side — the nav being right is convenience, not security.
 */

export type IconName =
  | "dashboard"
  | "returns"
  | "eod"
  | "inventory"
  | "packing"
  | "admin"
  | "users"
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

/**
 * THERE IS NO "CHECK OUT" AND NO "CHECK IN" TAB, and that is the point.
 *
 * Choosing between them is a decision made before the app knows who is standing
 * there — the volunteer has a person, not a task. So the front door is a SID
 * box, and what that person needs is worked out from what they are due and what
 * they are holding. Both flows hang off `/person/[sid]`, which is reached by
 * looking somebody up rather than by navigating to it.
 */
export const NAV_ITEMS: readonly NavItem[] = [
  { href: "/", label: "Desk", shortLabel: "Desk", capability: "person.lookup", icon: "dashboard", primary: true },
  { href: "/owed", label: "Still owed", shortLabel: "Owed", capability: "overdue.view", icon: "returns", primary: true },
  { href: "/eod", label: "End-of-day checks", shortLabel: "EoD", capability: "eod.verify", icon: "eod", primary: true },
  /**
   * Its own destination rather than a corner of Setup, and that follows from
   * who does it: packing happens in a store room, on a phone, and everybody
   * from VOLUNTEER up holds `box.pack` — while Setup is ADMIN-only. Filing it
   * under Setup would hide it from exactly the people doing the work.
   */
  { href: "/packing", label: "Packing", shortLabel: "Packing", capability: "box.pack", icon: "packing" },
  { href: "/setup", label: "Setup", shortLabel: "Setup", capability: "item.manage", icon: "inventory" },
  { href: "/people", label: "People", shortLabel: "People", capability: "person.createTemporary", icon: "admin" },
  { href: "/access", label: "Access", shortLabel: "Access", capability: "user.manage", icon: "users" },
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
