import "dotenv/config";

import type { GenderScope, Role } from "@/generated/prisma/client";
import { writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";

/**
 * Local seed: one synthetic user per role.
 *
 *   npx prisma db seed
 *
 * These are the accounts the development sign-in offers. Every address is on
 * `example.test`, a domain reserved by RFC 2606 that can never receive mail or
 * belong to a Google account, so none of them could sign in through Google even
 * if this ran against a real database.
 *
 * It still refuses to run in production: seeding is a development affordance,
 * and a production database should only ever gain users through `user.create`.
 *
 * Idempotent: an existing user is left exactly as it is, so re-running never
 * undoes a role change made in the app. Each new user and its USER_CREATED
 * audit row are written in one transaction (invariant 20).
 */

interface DevUser {
  email: string;
  name: string;
  role: Role;
  genderScope: GenderScope;
  isAuditor?: boolean;
}

export const DEV_USERS: readonly DevUser[] = [
  { email: "owner@example.test", name: "Demo Owner", role: "OWNER", genderScope: "BOTH", isAuditor: true },
  { email: "admin@example.test", name: "Demo Admin", role: "ADMIN", genderScope: "BOTH" },
  { email: "logistics@example.test", name: "Demo Logistics", role: "LOGISTICS", genderScope: "BOTH" },
  { email: "eod@example.test", name: "Demo EoD Checker", role: "EOD_CHECKER", genderScope: "BOTH" },
  { email: "volunteer.gents@example.test", name: "Demo Volunteer (Gents)", role: "VOLUNTEER", genderScope: "GENTS" },
  { email: "volunteer.ladies@example.test", name: "Demo Volunteer (Ladies)", role: "VOLUNTEER", genderScope: "LADIES" },
];

async function main(): Promise<void> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Refusing to seed development users with NODE_ENV=production.");
  }

  for (const user of DEV_USERS) {
    const existing = await db.user.findUnique({ where: { email: user.email }, select: { id: true } });
    if (existing) {
      console.log(`  exists:  ${user.email}`);
      continue;
    }

    await db.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          email: user.email,
          name: user.name,
          role: user.role,
          genderScope: user.genderScope,
          isAuditor: user.isAuditor ?? false,
          isActive: true,
        },
      });
      await writeAudit(tx, {
        action: "USER_CREATED",
        actorEmail: "system:seed",
        entityType: "User",
        entityId: created.id,
        summary: `Development user seeded: ${user.email} (${user.role})`,
      });
    });
    console.log(`  created: ${user.email} (${user.role})`);
  }
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
