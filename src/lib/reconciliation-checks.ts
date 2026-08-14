/**
 * The reconciliation check list, as plain data.
 *
 * Split out of the service deliberately. The results screen is a client
 * component and needs these labels at RUNTIME; importing them from
 * `services/reconciliation.ts` drags `db` — and therefore all of Prisma — into
 * the browser bundle, which fails the build with an opaque chunking error.
 *
 * Same trap as `eod-reasons.ts`. If a client component needs a value from a
 * service, the value belongs in a module like this one.
 */

export const CHECKS = ["R1", "R2", "R3", "R4", "R5", "R6", "R7", "R8"] as const;

export type CheckId = (typeof CHECKS)[number];

export const CHECK_DESCRIPTIONS: Record<CheckId, string> = {
  R1: "verifiedReturnedQty matches the verified allocations",
  R2: "pendingReturnedQty matches the allocations still awaiting EoD",
  R3: "No checkout line is repaid more than it lent",
  R4: "No live allocation belongs to a failed return line",
  R5: "No item has negative availability or negative on-loan",
  R6: "The app’s on-loan figure matches an independent re-derivation",
  R7: "Every checkout line belongs to its transaction's person",
  R8: "Each return line's allocations sum to its quantity",
};
