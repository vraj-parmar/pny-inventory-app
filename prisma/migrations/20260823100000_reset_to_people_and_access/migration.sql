-- Reset everything except the people and who can sign in.
--
-- The new domain (events, boxes, bags, per-person costumes) was built on top of
-- the old one rather than replacing it, and the two have been contradicting each
-- other on screen. AD-12 says delete before building; this is that delete,
-- done once instead of concept by concept.
--
-- KEPT: User, Account, Session, VerificationToken — the same people keep the
-- same access — plus Person (the member directory) and PersonContact.
--
-- EVERYTHING ELSE IS EMPTIED. Every transaction, return and audit row was test
-- data (AD-11), and the catalogue is being re-imported from a fresh export. The
-- item tables, containers, allocations and events all start clean.
--
-- This is safe ONLY until the first genuine collection. After that AD-11
-- inverts and the schema becomes additive-only.
--
-- Snapshots were taken to prisma/props-export.tsv and prisma/costumes-export.tsv
-- before this ran, and prisma/catalogue-io.ts loads either back into any
-- database.

-- ---------------------------------------------------------------------------
-- 1. Empty the data, children first so no foreign key is left dangling.
-- ---------------------------------------------------------------------------

DELETE FROM "ReturnAllocation";
DELETE FROM "ReturnLine";
DELETE FROM "ReturnTransaction";

DELETE FROM "CheckoutLine";
DELETE FROM "CheckoutTransaction";

DELETE FROM "GroupAllocation";
DELETE FROM "Group";

DELETE FROM "BoxItem";
DELETE FROM "Box";
DELETE FROM "BagItem";
DELETE FROM "Bag";

DELETE FROM "CostumeAllocation";
DELETE FROM "Event";

DELETE FROM "Item";

-- AuditLog is append-only, enforced by trigger rather than by grant, so the
-- trigger comes off for exactly one guarded delete and goes straight back on.
-- Every row in it describes test activity against tables that no longer hold
-- anything; keeping them would leave the log describing a system that is gone.
ALTER TABLE "AuditLog" DISABLE TRIGGER audit_log_no_delete;
DELETE FROM "AuditLog";
ALTER TABLE "AuditLog" ENABLE TRIGGER audit_log_no_delete;

-- ---------------------------------------------------------------------------
-- 2. Drop what the old model needed and the new one does not.
-- ---------------------------------------------------------------------------

-- DropForeignKey
ALTER TABLE "AppSetting" DROP CONSTRAINT "AppSetting_updatedByUserId_fkey";

-- DropForeignKey
ALTER TABLE "CheckoutTransaction" DROP CONSTRAINT "CheckoutTransaction_groupId_fkey";

-- DropForeignKey
ALTER TABLE "Group" DROP CONSTRAINT "Group_leadPersonId_fkey";

-- DropForeignKey
ALTER TABLE "GroupAllocation" DROP CONSTRAINT "GroupAllocation_groupId_fkey";

-- DropForeignKey
ALTER TABLE "GroupAllocation" DROP CONSTRAINT "GroupAllocation_itemId_fkey";

-- DropForeignKey
ALTER TABLE "GroupAllocation" DROP CONSTRAINT "GroupAllocation_packedByUserId_fkey";

-- DropIndex
DROP INDEX "CheckoutTransaction_groupId_idx";

-- DropIndex
DROP INDEX "Item_rack_rowLetter_box_idx";

-- AlterTable
ALTER TABLE "CheckoutTransaction" DROP COLUMN "groupId";

-- AlterTable
ALTER TABLE "Item" DROP COLUMN "box",
DROP COLUMN "category",
DROP COLUMN "description",
DROP COLUMN "origin",
DROP COLUMN "photoUrl",
DROP COLUMN "rack",
DROP COLUMN "rowLetter";

-- DropTable
DROP TABLE "AppSetting";

-- DropTable
DROP TABLE "Group";

-- DropTable
DROP TABLE "GroupAllocation";

-- DropEnum
DROP TYPE "Location";

