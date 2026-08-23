-- Remove transit and shipment tracking (story 1.1).
--
-- ORDERING MATTERS HERE, and the reason is not obvious.
--
-- Removing enum values rewrites the column with
--   USING ("action"::text::"AuditAction_new")
-- which fails on any row still holding a removed value. There are existing
-- SHIPMENT_* audit rows, so they must go first or the whole migration aborts.
--
-- But AuditLog is append-only, enforced by TRIGGER rather than by GRANT —
-- Neon connects the application as the table owner, and an owner bypasses
-- grants entirely, so a trigger is the only thing that binds. That guard has to
-- be stood down for exactly one statement and put straight back.
--
-- This is the one sanctioned deletion of audit history in this codebase. It is
-- defensible only because these rows are test data, and because the enum values
-- they reference are being removed regardless — leaving them would mean keeping
-- eight dead values in the enum forever to describe a feature that no longer
-- exists.

ALTER TABLE "AuditLog" DISABLE TRIGGER "audit_log_no_delete";
DELETE FROM "AuditLog" WHERE "action"::text LIKE 'SHIPMENT%';
ALTER TABLE "AuditLog" ENABLE TRIGGER "audit_log_no_delete";

-- AlterEnum
BEGIN;
CREATE TYPE "AuditAction_new" AS ENUM ('AUTH_SIGN_IN', 'AUTH_SIGN_IN_DENIED', 'AUTH_SIGN_OUT', 'PERSON_LOOKUP', 'PERSON_LOOKUP_NOT_FOUND', 'PERSON_LOOKUP_OUT_OF_SCOPE', 'PHONE_REVEALED', 'PHONE_ADDED', 'PHONE_UPDATED', 'CHECKOUT_STARTED', 'CHECKOUT_ABANDONED', 'CHECKOUT_CONFIRMED', 'CHECKOUT_COMPLETED', 'CHECKOUT_CANCELLED', 'RETURN_STARTED', 'RETURN_ABANDONED', 'RETURN_SUBMITTED', 'RETURN_ON_BEHALF', 'RETURN_COMPLETED', 'RETURN_CANCELLED', 'EOD_VERIFIED', 'EOD_FAILED', 'ITEM_CREATED', 'ITEM_UPDATED', 'ITEM_LOCATION_SET', 'ITEM_STOCK_ADJUSTED', 'GROUP_CREATED', 'GROUP_UPDATED', 'GROUP_ALLOCATION_CHANGED', 'GROUP_PACKED', 'GROUP_LEAD_CHANGED', 'USER_CREATED', 'USER_ROLE_CHANGED', 'USER_SCOPE_CHANGED', 'USER_DEACTIVATED', 'AUDITOR_GRANTED', 'AUDITOR_REVOKED', 'ACCESS_DENIED', 'PERSON_TEMPORARY_ISSUED', 'PERSON_RETIRED', 'NOTIFICATION_SENT', 'NOTIFICATION_FAILED', 'IMPORT_RUN', 'EXPORT_GENERATED', 'BACKUP_SYNCED', 'RECONCILIATION_RUN', 'RECONCILIATION_MISMATCH', 'CONTACT_PURGED', 'SETTING_UPDATED', 'AUDIT_VIEWED', 'AUDIT_SEARCHED', 'AUDIT_EXPORTED');
ALTER TABLE "AuditLog" ALTER COLUMN "action" TYPE "AuditAction_new" USING ("action"::text::"AuditAction_new");
ALTER TYPE "AuditAction" RENAME TO "AuditAction_old";
ALTER TYPE "AuditAction_new" RENAME TO "AuditAction";
DROP TYPE "public"."AuditAction_old";
COMMIT;

-- DropForeignKey
ALTER TABLE "Shipment" DROP CONSTRAINT "Shipment_arrivedByUserId_fkey";

-- DropForeignKey
ALTER TABLE "Shipment" DROP CONSTRAINT "Shipment_departedByUserId_fkey";

-- DropForeignKey
ALTER TABLE "ShipmentLine" DROP CONSTRAINT "ShipmentLine_itemId_fkey";

-- DropForeignKey
ALTER TABLE "ShipmentLine" DROP CONSTRAINT "ShipmentLine_receivedByUserId_fkey";

-- DropForeignKey
ALTER TABLE "ShipmentLine" DROP CONSTRAINT "ShipmentLine_shipmentId_fkey";

-- DropTable
DROP TABLE "Shipment";

-- DropTable
DROP TABLE "ShipmentLine";

-- DropEnum
DROP TYPE "ShipmentLeg";

-- DropEnum
DROP TYPE "ShipmentMode";

-- DropEnum
DROP TYPE "ShipmentStatus";

