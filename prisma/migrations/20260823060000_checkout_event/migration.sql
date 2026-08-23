-- Record which day a collection was for.
--
-- Additive and nullable. Without it the pick-list cannot tell Box 12 from Box
-- 20 and sends the volunteer to both, on every collection by a lead who runs a
-- group on more than one day.

-- AlterTable
ALTER TABLE "CheckoutTransaction" ADD COLUMN     "eventId" TEXT;

-- AddForeignKey
ALTER TABLE "CheckoutTransaction" ADD CONSTRAINT "CheckoutTransaction_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "Event"("id") ON DELETE SET NULL ON UPDATE CASCADE;

