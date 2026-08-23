-- Where a temporary person is visiting from.
--
-- Additive and nullable. Directory people arrive without it; for a temporary
-- person it is the fact that makes them reconcilable afterwards, since not
-- being from Paris is the commonest reason to be absent from a Paris directory.

-- AlterTable
ALTER TABLE "Person" ADD COLUMN     "country" TEXT;

