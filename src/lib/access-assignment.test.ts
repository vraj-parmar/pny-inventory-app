import { describe, expect, it } from "vitest";

import type { GenderScope, Role } from "@/generated/prisma/client";
import { assignableRoles, assignableScopes } from "@/lib/capabilities";

/**
 * Who may hand out what (docs/spec/12-access-control.md).
 *
 * Pure functions, so they are tested directly. The self-edit and
 * owner-only-for-admins rules live in the service and are enforced against the
 * database; these cover the part that decides what appears in the dropdown.
 */

describe("assignableRoles", () => {
  it("lets an owner assign anything, including another owner", () => {
    // Deliberate: this event has three owners, all needing to grant access.
    expect(assignableRoles({ role: "OWNER" })).toEqual([
      "OWNER",
      "ADMIN",
      "LOGISTICS",
      "EOD_CHECKER",
      "VOLUNTEER",
    ]);
  });

  it("stops an admin minting peers", () => {
    const roles = assignableRoles({ role: "ADMIN" });
    expect(roles).not.toContain("ADMIN");
    expect(roles).not.toContain("OWNER");
    expect(roles).toEqual(["LOGISTICS", "EOD_CHECKER", "VOLUNTEER"]);
  });

  it("gives everyone below admin nothing to assign", () => {
    for (const role of ["LOGISTICS", "EOD_CHECKER", "VOLUNTEER"] as Role[]) {
      expect(assignableRoles({ role }), role).toEqual([]);
    }
  });
});

describe("assignableScopes", () => {
  it("lets a both-scoped user assign any scope", () => {
    expect(assignableScopes({ genderScope: "BOTH" })).toEqual(["BOTH", "GENTS", "LADIES"]);
  });

  it("never lets a scoped user grant access wider than their own", () => {
    // A gents-scoped admin creating a BOTH user would be a privilege escalation
    // laundered through a second account.
    for (const scope of ["GENTS", "LADIES"] as GenderScope[]) {
      expect(assignableScopes({ genderScope: scope }), scope).toEqual([scope]);
    }
  });
});
