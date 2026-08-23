-- Record which box a checked-out prop came from.
--
-- Props are worked at box level end to end. The box cannot be derived at read
-- time because the same prop sits in several boxes; only the line knows which
-- one was opened. Null for anything added loose at the desk.

-- AlterTable
ALTER TABLE "CheckoutLine" ADD COLUMN     "boxId" TEXT;

-- AddForeignKey
ALTER TABLE "CheckoutLine" ADD CONSTRAINT "CheckoutLine_boxId_fkey" FOREIGN KEY ("boxId") REFERENCES "Box"("id") ON DELETE SET NULL ON UPDATE CASCADE;

