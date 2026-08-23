-- Record which check-out claimed a container.
--
-- Cancelling a check-out means nothing was handed over, so the box and the
-- costume allocation have to become collectable again. Without knowing which
-- transaction is holding them, a cancel could release a container that a
-- DIFFERENT desk has since claimed.

-- AlterTable
ALTER TABLE "Box" ADD COLUMN     "collectedTxId" TEXT;

-- AlterTable
ALTER TABLE "CostumeAllocation" ADD COLUMN     "collectedTxId" TEXT;

