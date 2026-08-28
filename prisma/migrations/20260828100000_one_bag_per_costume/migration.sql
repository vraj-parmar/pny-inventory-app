-- One costume lives in exactly one bag.
--
-- A bag organises costumes; it does not allocate them. Many costumes share a
-- bag, but a costume is never in two — which is what makes the bag lookup the
-- costume's PROVENANCE. The shelving list names a bag so the garment goes back
-- where it came from and is findable next time.
--
-- The old `(bagId, itemId)` unique only stopped the same costume appearing
-- twice in the SAME bag. It allowed the same costume in two DIFFERENT bags, and
-- the return screen would then say "Bag 1 or Bag 7B" with nothing recording
-- which was opened.
--
-- This will FAIL LOUDLY if any costume is already in two bags, which is the
-- correct behaviour: that state is the bug, and silently picking a winner would
-- hide it. Verified against production before writing this — 22 costumes, 22
-- placements, every one in exactly one bag.

DROP INDEX IF EXISTS "BagItem_bagId_itemId_key";

CREATE UNIQUE INDEX "BagItem_itemId_key" ON "BagItem"("itemId");
