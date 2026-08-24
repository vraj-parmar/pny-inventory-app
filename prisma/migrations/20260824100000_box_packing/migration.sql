-- Packing: who declared a box packed, and when.
--
-- Purely ADDITIVE. Two nullable columns and two enum values, no backfill and no
-- SET NOT NULL, so this is safe under the forward-only rule now that collection
-- is days away. `isPacked` and `BoxItem.packedQty` already exist and are
-- untouched here — until now nothing ever wrote to either.

ALTER TABLE "Box" ADD COLUMN "packedAt"       TIMESTAMP(3);
ALTER TABLE "Box" ADD COLUMN "packedByUserId" TEXT;

-- Enum values are ADDED, never removed. AuditLog is append-only and rows
-- already carry GROUP_ALLOCATION_CHANGED; dropping it would make them
-- undecodable. The old GROUP_* values simply stop being written.
--
-- Adding a value inside a transaction is fine on Postgres 12+, which Neon is.
-- The new value may not be USED until this commits, and nothing here does.
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'ALLOCATION_CHANGED';
ALTER TYPE "AuditAction" ADD VALUE IF NOT EXISTS 'BOX_PACKED';
