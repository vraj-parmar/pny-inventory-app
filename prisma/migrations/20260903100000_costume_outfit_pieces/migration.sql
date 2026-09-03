-- A person may hold several pieces for one day, but never the same one twice.
--
-- `CostumeAllocation_eventId_personId_key` encoded "one costume per person per
-- day". That was true until the Parade Day ladies list: 41 of its 377 women
-- are dressed in an OUTFIT — Rajasthani Costume plus its Jewellery, Tribal
-- outfit plus its Jewellery, Odisha Costume plus Headpiece plus Jewellery.
-- One thing to wear, two or three rows in the catalogue, each in its own bag.
--
-- The old key would have discarded 46 of 423 rows, and the paste planner would
-- have done it quietly — warning "one costume each" and keeping whichever line
-- came last. The failure would have surfaced on the morning of the 5th, as
-- somebody handed a sari with no jewellery.
--
-- itemId joins the key rather than the constraint simply being dropped: a
-- person still cannot be given the same garment twice, so re-applying an
-- import stays idempotent.
--
-- SAFE ON EXISTING DATA. The old constraint is strictly tighter than the new
-- one, so nothing already stored can violate it. Verified against production
-- before applying: 157 allocations, no duplicates on any key.
--
-- The dropped unique index also served lookups by (eventId, personId), which
-- several reads still do, so an ordinary index replaces it.

DROP INDEX IF EXISTS "CostumeAllocation_eventId_personId_key";

CREATE UNIQUE INDEX "CostumeAllocation_eventId_personId_itemId_key"
  ON "CostumeAllocation" ("eventId", "personId", "itemId");

CREATE INDEX "CostumeAllocation_eventId_personId_idx"
  ON "CostumeAllocation" ("eventId", "personId");
