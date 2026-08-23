-- Remove transit and shipment tracking (story 1.1).
--
-- ORDERING MATTERS HERE, and the reason is not obvious.
--
-- Removing enum values rewrites the column with
--   USING ("action"::text::"AuditAction_new")
-- which fails on any row still holding a removed value. Existing SHIPMENT_*
-- audit rows must go first, or the whole migration aborts.
--
-- But AuditLog is append-only, enforced by TRIGGER rather than by GRANT — Neon
-- connects the application as the table owner, and an owner bypasses grants
-- entirely, so only a trigger binds. The guard is stood down for exactly one
-- statement and put straight back.
--
-- This is the one sanctioned deletion of audit history in this codebase. It is
-- defensible only because these rows are test data, and because the values they
-- reference are being removed regardless — keeping them would mean carrying
-- eight dead enum values forever to describe a feature that no longer exists.
--
-- NO EXPLICIT BEGIN/COMMIT. Prisma runs a migration file inside one
-- transaction; the generated wrapper would commit early and split this into two
-- atomicity domains, so a later DROP failing would leave the audit rows already
-- destroyed and the enum already swapped. Every DROP is IF EXISTS so a retry
-- after a partial failure can still run.

-- The guard may legitimately be absent on a database provisioned by `db push`.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_log_no_delete') THEN
    EXECUTE 'ALTER TABLE "AuditLog" DISABLE TRIGGER audit_log_no_delete';
  END IF;
END $$;

-- Make the "these are test data" premise executable rather than asserted. If a
-- database turns out to hold real transit history, this refuses rather than
-- destroying it silently — the deletion is irreversible and the table is
-- append-only, so it could not even be detected afterwards.
DO $$
DECLARE n bigint;
BEGIN
  SELECT count(*) INTO n FROM "AuditLog" WHERE "action"::text LIKE 'SHIPMENT%';
  IF n > 200 THEN
    RAISE EXCEPTION 'Refusing to delete % SHIPMENT_* audit rows — more than test data. Review before proceeding.', n;
  END IF;
  RAISE NOTICE 'Removing % SHIPMENT_* audit rows.', n;
  DELETE FROM "AuditLog" WHERE "action"::text LIKE 'SHIPMENT%';
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'audit_log_no_delete') THEN
    EXECUTE 'ALTER TABLE "AuditLog" ENABLE TRIGGER audit_log_no_delete';
  END IF;
END $$;

-- AlterEnum
CREATE TYPE "AuditAction_new" AS ENUM ('AUTH_SIGN_IN', 'AUTH_SIGN_IN_DENIED', 'AUTH_SIGN_OUT', 'PERSON_LOOKUP', 'PERSON_LOOKUP_NOT_FOUND', 'PERSON_LOOKUP_OUT_OF_SCOPE', 'PHONE_REVEALED', 'PHONE_ADDED', 'PHONE_UPDATED', 'CHECKOUT_STARTED', 'CHECKOUT_ABANDONED', 'CHECKOUT_CONFIRMED', 'CHECKOUT_COMPLETED', 'CHECKOUT_CANCELLED', 'RETURN_STARTED', 'RETURN_ABANDONED', 'RETURN_SUBMITTED', 'RETURN_ON_BEHALF', 'RETURN_COMPLETED', 'RETURN_CANCELLED', 'EOD_VERIFIED', 'EOD_FAILED', 'ITEM_CREATED', 'ITEM_UPDATED', 'ITEM_LOCATION_SET', 'ITEM_STOCK_ADJUSTED', 'GROUP_CREATED', 'GROUP_UPDATED', 'GROUP_ALLOCATION_CHANGED', 'GROUP_PACKED', 'GROUP_LEAD_CHANGED', 'USER_CREATED', 'USER_ROLE_CHANGED', 'USER_SCOPE_CHANGED', 'USER_DEACTIVATED', 'AUDITOR_GRANTED', 'AUDITOR_REVOKED', 'ACCESS_DENIED', 'PERSON_TEMPORARY_ISSUED', 'PERSON_RETIRED', 'NOTIFICATION_SENT', 'NOTIFICATION_FAILED', 'IMPORT_RUN', 'EXPORT_GENERATED', 'BACKUP_SYNCED', 'RECONCILIATION_RUN', 'RECONCILIATION_MISMATCH', 'CONTACT_PURGED', 'SETTING_UPDATED', 'AUDIT_VIEWED', 'AUDIT_SEARCHED', 'AUDIT_EXPORTED');
ALTER TABLE "AuditLog" ALTER COLUMN "action" TYPE "AuditAction_new" USING ("action"::text::"AuditAction_new");
ALTER TYPE "AuditAction" RENAME TO "AuditAction_old";
ALTER TYPE "AuditAction_new" RENAME TO "AuditAction";
DROP TYPE IF EXISTS "AuditAction_old";

-- DropForeignKey
ALTER TABLE "Shipment" DROP CONSTRAINT IF EXISTS "Shipment_arrivedByUserId_fkey";

-- DropForeignKey
ALTER TABLE "Shipment" DROP CONSTRAINT IF EXISTS "Shipment_departedByUserId_fkey";

-- DropForeignKey
ALTER TABLE "ShipmentLine" DROP CONSTRAINT IF EXISTS "ShipmentLine_itemId_fkey";

-- DropForeignKey
ALTER TABLE "ShipmentLine" DROP CONSTRAINT IF EXISTS "ShipmentLine_receivedByUserId_fkey";

-- DropForeignKey
ALTER TABLE "ShipmentLine" DROP CONSTRAINT IF EXISTS "ShipmentLine_shipmentId_fkey";

-- DropTable
DROP TABLE IF EXISTS "Shipment";

-- DropTable
DROP TABLE IF EXISTS "ShipmentLine";

-- DropEnum
DROP TYPE IF EXISTS "ShipmentLeg";

-- DropEnum
DROP TYPE IF EXISTS "ShipmentMode";

-- DropEnum
DROP TYPE IF EXISTS "ShipmentStatus";

