-- Denormalise `onLoan` onto Item.
--
-- The one place the design contradicted itself. `CheckoutLine.verifiedReturnedQty`
-- and `pendingReturnedQty` exist PRECISELY so a quantity is an O(1) single-row
-- read rather than an aggregate over the return history — but only the return
-- side was ever denormalised. Availability re-aggregated
-- `CheckoutLine ⋈ CheckoutTransaction` from scratch on every read, including
-- inside the check-out transaction with the item locks held.
--
-- Additive and backfilled in the same statement, so there is no window where
-- the column exists and is wrong.

ALTER TABLE "Item" ADD COLUMN "onLoanQty" INTEGER NOT NULL DEFAULT 0;

-- The same arithmetic the reads used, and the same statuses:
-- stock commits at AWAITING_HANDOVER, not at COMPLETED, and CANCELLED releases.
UPDATE "Item" i
SET "onLoanQty" = COALESCE((
  SELECT SUM(cl.qty - cl."verifiedReturnedQty")
  FROM "CheckoutLine" cl
  JOIN "CheckoutTransaction" ct ON ct.id = cl."transactionId"
  WHERE cl."itemId" = i.id
    AND ct.status IN ('AWAITING_HANDOVER', 'COMPLETED')
), 0);
