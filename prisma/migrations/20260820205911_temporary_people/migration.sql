-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "AuditAction" ADD VALUE 'PERSON_TEMPORARY_ISSUED';
ALTER TYPE "AuditAction" ADD VALUE 'PERSON_RETIRED';

-- AlterTable
ALTER TABLE "Person" ADD COLUMN     "isTemporary" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "Person_isTemporary_idx" ON "Person"("isTemporary");
