import type { DefaultSession } from "next-auth";

import type { GenderScope, Role } from "@/generated/prisma/client";

/**
 * Session and adapter-user typing.
 *
 * These fields are for RENDERING convenience only. Authorisation decisions
 * always re-read the user from the database in the service layer — a session is
 * a claim, not a fact (docs/spec/12-access-control.md).
 */
declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      role: Role;
      genderScope: GenderScope;
      isAuditor: boolean;
      isActive: boolean;
    } & DefaultSession["user"];
  }
}

declare module "next-auth/adapters" {
  interface AdapterUser {
    role: Role;
    genderScope: GenderScope;
    isAuditor: boolean;
    isActive: boolean;
  }
}

export {};
