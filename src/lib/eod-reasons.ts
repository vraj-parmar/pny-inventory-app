import type { EodFailReason } from "@/generated/prisma/client";

/**
 * Fail reasons, in their own module so CLIENT components can import them.
 *
 * These used to live in src/lib/services/eod.ts. Importing a runtime value from
 * a service module pulls the whole module — and therefore Prisma — into the
 * browser bundle, which fails the build. Types are erased and safe to import
 * from anywhere; values are not.
 */
export const FAIL_REASONS: Array<{ value: EodFailReason; label: string }> = [
  { value: "NOT_ON_SHELF", label: "Not on the shelf" },
  { value: "WRONG_QUANTITY", label: "Wrong quantity" },
  { value: "WRONG_ITEM", label: "Wrong item" },
  { value: "OTHER", label: "Something else" },
];
