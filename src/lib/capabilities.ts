import type { Gender, GenderScope, Role } from "@/generated/prisma/client";

/**
 * The capability matrix from docs/spec/12-access-control.md, as executable data.
 *
 * Access has two INDEPENDENT dimensions:
 *   - Role  — WHAT you may do. Hierarchical.
 *   - Scope — WHOSE data you may do it to. GENTS | LADIES | BOTH.
 *
 * Gender is a scope, not a role. Folding it into the role list would double
 * every role and guarantee someone eventually forgets one.
 *
 * `audit.view` is deliberately absent from the role grants below: it depends on
 * the orthogonal `isAuditor` flag, because reading the audit log is not "more
 * of" the same authority. An admin has no business reading it by virtue of
 * being an admin.
 */

export const CAPABILITIES = [
  "desk.checkout",
  "desk.checkin",
  "desk.checkin.onBehalf",
  "person.lookup",
  "person.revealPhone",
  "person.updatePhone",
  "person.createTemporary",
  "person.retire",
  "item.view",
  "overdue.view",
  "group.checkout",
  "box.pack",
  "dashboard.view",
  "eod.verify",
  "item.manage",
  "item.adjustStock",
  "group.manage",
  "overdue.export",
  "export.damageLoss",
  "export.contact",
  "contact.purge",
  "import.run",
  "backup.runNow",
  "settings.manage",
  "user.manage",
  "user.manageAdmins",
  "user.grantAuditor",
  "audit.view",
  "reconciliation.run",
] as const;

export type Capability = (typeof CAPABILITIES)[number];

/**
 * Role inheritance. A role holds everything its parents hold.
 *
 *        OWNER
 *          |
 *        ADMIN
 *        /    \
 * LOGISTICS  EOD_CHECKER
 *        \    /
 *      VOLUNTEER
 *
 * Note this is a TREE, not a straight line. LOGISTICS and EOD_CHECKER are
 * siblings: neither inherits the other, so a logistics user cannot verify
 * returns and an EoD checker cannot manage the catalogue. A simple numeric rank
 * would get that wrong.
 */
const ROLE_INHERITS: Record<Role, readonly Role[]> = {
  OWNER: ["ADMIN"],
  ADMIN: ["LOGISTICS", "EOD_CHECKER"],
  LOGISTICS: ["VOLUNTEER"],
  EOD_CHECKER: ["VOLUNTEER"],
  VOLUNTEER: [],
};

/** What each role adds directly, before inheritance. */
const DIRECT_GRANTS: Record<Role, readonly Capability[]> = {
  VOLUNTEER: [
    "desk.checkout",
    "desk.checkin",
    "desk.checkin.onBehalf",
    "person.lookup",
    "person.revealPhone",
    "person.updatePhone",
    "item.view",
    "overdue.view",
    "group.checkout",
    /**
     * Packing a box, counting its contents and ticking them off.
     *
     * Granted from VOLUNTEER up, because packing happens in a store room on a
     * phone and the people doing it are whoever is in the room. Note this is
     * strictly weaker than `item.manage`: a packer records what they FOUND, and
     * cannot change what the box is supposed to hold.
     */
    "box.pack",
    "dashboard.view",
  ],
  EOD_CHECKER: ["eod.verify"],
  /** Retained until the role collapse in story 1.5; transit was its only duty. */
  LOGISTICS: [],
  ADMIN: [
    /**
     * Issuing a person who is not in the directory, and retiring one.
     *
     * ADMIN and above only. The directory is authoritative and a volunteer at a
     * busy desk is the worst place to invent a person (D12) — the override
     * exists, but it needs somebody senior standing there.
     */
    "person.createTemporary",
    "person.retire",
    "item.manage",
    "item.adjustStock",
    "group.manage",
    "overdue.export",
    "export.damageLoss",
    "import.run",
    "backup.runNow",
    "settings.manage",
    "user.manage",
    "reconciliation.run",
  ],
  OWNER: [
    "user.manageAdmins",
    "user.grantAuditor",
    "export.contact",
    "contact.purge",
  ],
};

function resolveCapabilities(role: Role, seen = new Set<Role>()): Set<Capability> {
  if (seen.has(role)) return new Set();
  seen.add(role);

  const result = new Set<Capability>(DIRECT_GRANTS[role]);
  for (const parent of ROLE_INHERITS[role]) {
    for (const capability of resolveCapabilities(parent, seen)) {
      result.add(capability);
    }
  }
  return result;
}

/** Effective capabilities per role, computed once at module load. */
export const ROLE_CAPABILITIES: Record<Role, ReadonlySet<Capability>> = {
  OWNER: resolveCapabilities("OWNER"),
  ADMIN: resolveCapabilities("ADMIN"),
  LOGISTICS: resolveCapabilities("LOGISTICS"),
  EOD_CHECKER: resolveCapabilities("EOD_CHECKER"),
  VOLUNTEER: resolveCapabilities("VOLUNTEER"),
};

/**
 * How gender scope applies to each capability.
 *
 *   "none"         — items are not gendered; there is no subject to check.
 *   "subject"      — check the subject person's gender against the caller's scope.
 *   "requiresBoth" — the caller must hold BOTH. A scope requirement, not a role
 *                    one: a GENTS-scoped user cannot act where both are needed.
 */
export type ScopeRule = "none" | "subject" | "requiresBoth";

export const CAPABILITY_SCOPE: Record<Capability, ScopeRule> = {
  "desk.checkout": "subject",
  "desk.checkin": "subject",
  "desk.checkin.onBehalf": "subject",
  "person.lookup": "subject",
  "person.revealPhone": "subject",
  "person.updatePhone": "subject",
  // A scoped admin may only issue or retire within their own gender — the same
  // rule that governs serving somebody.
  "person.createTemporary": "subject",
  "person.retire": "subject",
  "item.view": "none",
  "overdue.view": "subject",
  "group.checkout": "subject",
  /**
   * "none", deliberately. A box is a crate of props, and counting what is in it
   * is not serving anybody — the lead's name appears only so the packer knows
   * whose box they are holding. Scoping it would stop a gents-scoped packer
   * counting a ladies group's crate, which is a store-room nuisance protecting
   * nothing: no phone number reaches a packing screen.
   */
  "box.pack": "none",
  "dashboard.view": "subject",
  "eod.verify": "subject",
  "item.manage": "none",
  "item.adjustStock": "none",
  "group.manage": "subject",
  "overdue.export": "subject",
  "export.damageLoss": "none",
  "export.contact": "subject",
  "contact.purge": "none",
  "import.run": "none",
  "backup.runNow": "none",
  "settings.manage": "none",
  "user.manage": "none",
  "user.manageAdmins": "none",
  "user.grantAuditor": "none",
  "audit.view": "none",
  "reconciliation.run": "none",
};

export interface CapabilityHolder {
  role: Role;
  genderScope: GenderScope;
  isAuditor: boolean;
}

/** Does this user hold the capability at all, ignoring the subject? */
export function hasCapability(
  user: CapabilityHolder,
  capability: Capability,
): boolean {
  if (capability === "audit.view") {
    // The orthogonal flag. OWNER holds it implicitly.
    return user.isAuditor || user.role === "OWNER";
  }

  if (!ROLE_CAPABILITIES[user.role].has(capability)) return false;

  if (CAPABILITY_SCOPE[capability] === "requiresBoth") {
    return user.genderScope === "BOTH";
  }

  return true;
}

/** Is this person within the caller's gender scope? */
export function isSubjectInScope(
  scope: GenderScope,
  subjectGender: Gender,
): boolean {
  return scope === "BOTH" || scope === subjectGender;
}

/**
 * Genders this user may act on — for narrowing database queries so out-of-scope
 * people never enter a result set in the first place.
 */
export function visibleGenders(scope: GenderScope): Gender[] {
  return scope === "BOTH" ? ["GENTS", "LADIES"] : [scope];
}

/** Every capability this user holds. For rendering navigation. */
export function capabilitiesFor(user: CapabilityHolder): Set<Capability> {
  return new Set(CAPABILITIES.filter((c) => hasCapability(user, c)));
}

/**
 * Which roles this user may hand out (docs/spec/12-access-control.md).
 *
 * An admin may only assign roles strictly BELOW their own, so admins cannot
 * mint peers. Lives here rather than in the users service because it is pure
 * policy — no database, no session — and that keeps it testable without
 * dragging Auth.js into a unit test.
 */
export function assignableRoles(actor: { role: Role }): Role[] {
  if (actor.role === "OWNER") {
    return ["OWNER", "ADMIN", "LOGISTICS", "EOD_CHECKER", "VOLUNTEER"];
  }
  if (actor.role === "ADMIN") {
    return ["LOGISTICS", "EOD_CHECKER", "VOLUNTEER"];
  }
  return [];
}

/**
 * Which scopes this user may hand out — never wider than their own.
 *
 * A gents-scoped admin creating a BOTH user would be a privilege escalation
 * laundered through a second account.
 */
export function assignableScopes(actor: { genderScope: GenderScope }): GenderScope[] {
  return actor.genderScope === "BOTH" ? ["BOTH", "GENTS", "LADIES"] : [actor.genderScope];
}
