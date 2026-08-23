import type { GenderScope, Role } from "@/generated/prisma/client";

/**
 * Human wording for roles and scopes.
 *
 * Kept out of `capabilities.ts` so the matrix stays a statement of policy, and
 * out of the components so the server list and the client form cannot drift
 * into calling the same role two different things.
 *
 * Contains no logic and imports nothing but types — safe on both sides.
 */

export const ROLE_LABELS: Record<Role, string> = {
  OWNER: "Owner",
  ADMIN: "Admin",
  LOGISTICS: "Logistics",
  EOD_CHECKER: "EoD checker",
  VOLUNTEER: "Volunteer",
};

/** One line on what the role adds, for the picker. Written for a volunteer. */
export const ROLE_DETAIL: Record<Role, string> = {
  OWNER: "Everything, plus audit access and contact exports. Only an owner can appoint another.",
  ADMIN: "The desk, plus items, imports, groups and volunteers. Cannot read the audit log.",
  LOGISTICS: "The desk. Retained pending the role review; no duties of its own.",
  EOD_CHECKER: "The desk, plus end-of-day verification of returns.",
  VOLUNTEER: "The desk: check out, check in, look people up, see returns due.",
};

export const SCOPE_LABELS: Record<GenderScope, string> = {
  BOTH: "Gents & Ladies",
  GENTS: "Gents only",
  LADIES: "Ladies only",
};

/** Compact form for a chip, where the row already gives context. */
export const SCOPE_SHORT: Record<GenderScope, string> = {
  BOTH: "Both",
  GENTS: "Gents",
  LADIES: "Ladies",
};
