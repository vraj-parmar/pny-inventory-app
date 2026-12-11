import { describe, expect, it } from "vitest";

import type { Gender, GenderScope, Role } from "@/generated/prisma/client";
import type { Capability, CapabilityHolder } from "@/lib/capabilities";
import {
  CAPABILITIES,
  CAPABILITY_SCOPE,
  capabilitiesFor,
  hasCapability,
  isSubjectInScope,
  visibleGenders,
} from "@/lib/capabilities";

/**
 * The permission matrix is a table, so it is tested as one
 * (docs/spec/12-access-control.md).
 *
 * EXPECTED below is transcribed from that document. If a change here makes a
 * test fail, the question is which of the two is wrong — do not just update the
 * expectation to match the code.
 */

const ROLES: Role[] = ["OWNER", "ADMIN", "LOGISTICS", "EOD_CHECKER", "VOLUNTEER"];

const holder = (
  role: Role,
  genderScope: GenderScope = "BOTH",
  isAuditor = false,
): CapabilityHolder => ({ role, genderScope, isAuditor });

/** Roles expected to hold each capability, at scope BOTH and isAuditor false. */
const EXPECTED: Record<Capability, Role[]> = {
  "desk.checkout": ["VOLUNTEER", "EOD_CHECKER", "LOGISTICS", "ADMIN", "OWNER"],
  "desk.checkin": ["VOLUNTEER", "EOD_CHECKER", "LOGISTICS", "ADMIN", "OWNER"],
  "desk.checkin.onBehalf": ["VOLUNTEER", "EOD_CHECKER", "LOGISTICS", "ADMIN", "OWNER"],
  "person.lookup": ["VOLUNTEER", "EOD_CHECKER", "LOGISTICS", "ADMIN", "OWNER"],
  "person.revealPhone": ["VOLUNTEER", "EOD_CHECKER", "LOGISTICS", "ADMIN", "OWNER"],
  "person.updatePhone": ["VOLUNTEER", "EOD_CHECKER", "LOGISTICS", "ADMIN", "OWNER"],
  // Deliberately NOT a volunteer's: the directory is authoritative, and
  // inventing a person at a busy desk needs somebody senior standing there.
  "person.createTemporary": ["ADMIN", "OWNER"],
  "person.retire": ["ADMIN", "OWNER"],
  "item.view": ["VOLUNTEER", "EOD_CHECKER", "LOGISTICS", "ADMIN", "OWNER"],
  "overdue.view": ["VOLUNTEER", "EOD_CHECKER", "LOGISTICS", "ADMIN", "OWNER"],
  "group.checkout": ["VOLUNTEER", "EOD_CHECKER", "LOGISTICS", "ADMIN", "OWNER"],
  // Everybody, because packing happens in a store room and the people doing it
  // are whoever is in the room. Strictly weaker than `item.manage`: a packer
  // records what they FOUND, never what the box is supposed to hold.
  "box.pack": ["VOLUNTEER", "EOD_CHECKER", "LOGISTICS", "ADMIN", "OWNER"],
  "dashboard.view": ["VOLUNTEER", "EOD_CHECKER", "LOGISTICS", "ADMIN", "OWNER"],
  "eod.verify": ["EOD_CHECKER", "ADMIN", "OWNER"],
  "item.manage": ["ADMIN", "OWNER"],
  "item.adjustStock": ["ADMIN", "OWNER"],
  "group.manage": ["ADMIN", "OWNER"],
  "overdue.export": ["ADMIN", "OWNER"],
  "export.damageLoss": ["ADMIN", "OWNER"],
  "import.run": ["ADMIN", "OWNER"],
  "backup.runNow": ["ADMIN", "OWNER"],
  "settings.manage": ["ADMIN", "OWNER"],
  "user.manage": ["ADMIN", "OWNER"],
  "reconciliation.run": ["ADMIN", "OWNER"],
  "export.contact": ["OWNER"],
  "contact.purge": ["OWNER"],
  "user.manageAdmins": ["OWNER"],
  "user.grantAuditor": ["OWNER"],
  "audit.view": ["OWNER"],
};

describe("capability matrix", () => {
  it("covers every capability with no blank cells", () => {
    for (const capability of CAPABILITIES) {
      expect(EXPECTED[capability], `${capability} missing from EXPECTED`).toBeDefined();
      expect(CAPABILITY_SCOPE[capability], `${capability} has no scope rule`).toBeDefined();
    }
    expect(Object.keys(EXPECTED).length).toBe(CAPABILITIES.length);
  });

  // Every capability × every role — the exhaustive sweep the docs ask for.
  for (const capability of CAPABILITIES) {
    for (const role of ROLES) {
      const allowed = EXPECTED[capability].includes(role);
      it(`${role} ${allowed ? "may" : "may NOT"} ${capability}`, () => {
        expect(hasCapability(holder(role), capability)).toBe(allowed);
      });
    }
  }
});

describe("role hierarchy", () => {
  it("gives OWNER every capability", () => {
    expect(capabilitiesFor(holder("OWNER")).size).toBe(CAPABILITIES.length);
  });

  it("keeps LOGISTICS and EOD_CHECKER as siblings, not a chain", () => {
    // The trap a numeric rank would fall into: neither inherits the other.
    expect(hasCapability(holder("LOGISTICS"), "eod.verify")).toBe(false);
  });

  it("leaves LOGISTICS holding exactly what a volunteer holds", () => {
    /**
     * Transit was its only duty, so the role now grants nothing of its own.
     * Asserted as set equality rather than by naming a capability it lacks: an
     * ADMIN-only capability would be absent whatever the tree looked like, so
     * that test would pass without testing anything.
     */
    const logistics = new Set(capabilitiesFor(holder("LOGISTICS")));
    const volunteer = new Set(capabilitiesFor(holder("VOLUNTEER")));
    expect([...logistics].sort()).toEqual([...volunteer].sort());
  });

  it("gives both siblings everything VOLUNTEER has", () => {
    for (const capability of capabilitiesFor(holder("VOLUNTEER"))) {
      expect(hasCapability(holder("LOGISTICS"), capability)).toBe(true);
      expect(hasCapability(holder("EOD_CHECKER"), capability)).toBe(true);
    }
  });
});

describe("gender scope", () => {

  it("does not restrict item capabilities by scope — the catalogue is shared", () => {
    expect(hasCapability(holder("ADMIN", "GENTS"), "item.manage")).toBe(true);
    expect(hasCapability(holder("VOLUNTEER", "LADIES"), "item.view")).toBe(true);
  });

  it("matches subjects to scope", () => {
    const cases: Array<[GenderScope, Gender, boolean]> = [
      ["BOTH", "GENTS", true],
      ["BOTH", "LADIES", true],
      ["GENTS", "GENTS", true],
      ["GENTS", "LADIES", false],
      ["LADIES", "LADIES", true],
      ["LADIES", "GENTS", false],
    ];
    for (const [scope, gender, expected] of cases) {
      expect(isSubjectInScope(scope, gender)).toBe(expected);
    }
  });

  it("narrows queries to visible genders", () => {
    expect(visibleGenders("BOTH")).toEqual(["GENTS", "LADIES"]);
    expect(visibleGenders("GENTS")).toEqual(["GENTS"]);
    expect(visibleGenders("LADIES")).toEqual(["LADIES"]);
  });
});

describe("audit access", () => {
  it("is the isAuditor flag, not a role", () => {
    expect(hasCapability(holder("ADMIN"), "audit.view")).toBe(false);
    expect(hasCapability(holder("VOLUNTEER", "BOTH", true), "audit.view")).toBe(true);
  });

  it("is held implicitly by OWNER", () => {
    expect(hasCapability(holder("OWNER", "BOTH", false), "audit.view")).toBe(true);
  });

  it("does not let an auditor grant audit access to anyone else", () => {
    const auditor = holder("ADMIN", "BOTH", true);
    expect(hasCapability(auditor, "audit.view")).toBe(true);
    expect(hasCapability(auditor, "user.grantAuditor")).toBe(false);
  });
});
