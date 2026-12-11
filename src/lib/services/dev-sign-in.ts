import { randomBytes } from "node:crypto";

import { z } from "zod";

import type { GenderScope, Role } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import {
  DEV_EMAIL_DOMAIN,
  DEV_SESSION_MAX_AGE_SECONDS,
  isDevSignInEnabled,
} from "@/lib/dev-sign-in";
import { type ServiceResult, fail, ok } from "@/lib/errors";
import { auditedTransaction } from "@/lib/tx";

/**
 * Development-only sign-in. The switch lives in src/lib/dev-sign-in.ts.
 *
 * Creates exactly what a Google sign-in would: a database `Session` row for an
 * existing user, plus its AUTH_SIGN_IN audit row in the same transaction. The
 * session strategy stays "database", so every check downstream is unchanged.
 *
 * This is the security boundary for the feature (invariant 14). The sign-in
 * page hides the controls when the feature is off, but a crafted request can
 * call the server action regardless, so the switch is re-checked here before
 * anything touches the database.
 *
 * `env` is a parameter so tests can prove the production refusal without
 * changing the real process environment.
 */

type Env = Readonly<Record<string, string | undefined>>;

const input = z.object({
  email: z
    .string()
    .trim()
    .toLowerCase()
    .refine((e) => e.endsWith(DEV_EMAIL_DOMAIN), "Not a development account"),
});

/** One answer for "feature off", "not a demo account" and "no such user" (invariant 17). */
function unavailable<T>(): ServiceResult<T> {
  return fail("NOT_FOUND", "Development sign-in is not available for this account");
}

export interface DevUserOption {
  email: string;
  name: string | null;
  role: Role;
  genderScope: GenderScope;
}

/** Active demo accounts, for the picker. Empty when the feature is off. */
export async function listDevUsers(env: Env = process.env): Promise<DevUserOption[]> {
  if (!isDevSignInEnabled(env)) return [];

  return db.user.findMany({
    where: { isActive: true, email: { endsWith: DEV_EMAIL_DOMAIN } },
    select: { email: true, name: true, role: true, genderScope: true },
    orderBy: { email: "asc" },
  });
}

export interface DevSession {
  sessionToken: string;
  expires: Date;
}

export async function createDevSession(
  raw: unknown,
  env: Env = process.env,
): Promise<ServiceResult<DevSession>> {
  if (!isDevSignInEnabled(env)) return unavailable();

  const parsed = input.safeParse(raw);
  if (!parsed.success) return unavailable();
  const { email } = parsed.data;

  const user = await db.user.findUnique({
    where: { email },
    select: { id: true, email: true, name: true, role: true, genderScope: true, isAuditor: true, isActive: true },
  });
  if (!user || !user.isActive) return unavailable();

  // Same shape and entropy as an Auth.js token: unguessable, never derived.
  const sessionToken = randomBytes(32).toString("hex");
  const expires = new Date(Date.now() + DEV_SESSION_MAX_AGE_SECONDS * 1000);

  const session = await auditedTransaction(user, async (tx) => {
    await tx.session.create({ data: { sessionToken, userId: user.id, expires } });
    return {
      result: { sessionToken, expires },
      audit: {
        action: "AUTH_SIGN_IN",
        entityType: "User",
        entityId: user.id,
        summary: `Signed in (development sign-in): ${user.email}`,
      },
    };
  });

  return ok(session);
}
