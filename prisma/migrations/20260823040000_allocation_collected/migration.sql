-- Mark a costume allocation as collected.
--
-- Additive. Box already had this; costumes did not, which meant the desk could
-- hand the same costume over twice and keep offering it to somebody already
-- holding it.
-- AlterTable
ALTER TABLE "CostumeAllocation" ADD COLUMN     "collectedAt" TIMESTAMP(3),
ADD COLUMN     "collectedByPersonId" TEXT;

