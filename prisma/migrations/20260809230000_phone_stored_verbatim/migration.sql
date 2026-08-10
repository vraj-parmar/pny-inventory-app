-- Phone numbers are stored exactly as supplied.
--
-- The app no longer parses, validates or normalises them: numbers are assumed
-- correct at source, both on import and when edited in the app.
--
-- `phoneE164` is renamed rather than dropped and re-added, so existing values
-- survive. The old name promised a normalisation that no longer happens, and a
-- column name that lies is worse than no name at all.
ALTER TABLE "PersonContact" RENAME COLUMN "phoneE164" TO "phone";

-- Held the ISO country resolved during parsing. Nothing derives it now.
ALTER TABLE "PersonContact" DROP COLUMN IF EXISTS "phoneCountry";
