-- Community Day, Monday 7 September 2026.
--
-- A third event day, confirmed by the owner. Like the other two it is created
-- by MIGRATION rather than a seed script, because a seed script does not run on
-- a Vercel build and a migration does — and an event the desk cannot see is an
-- event where a group arrives to be told they have nothing.
--
-- The date is also the return-by date: everything is handed back at the end of
-- the event day. sortOrder 30 puts it after Parade Day (20), which matches its
-- date, so the desk lists the three days in the order they happen.
--
-- ON CONFLICT so a re-run is a no-op rather than a failed deploy.

INSERT INTO "Event" ("id", "code", "name", "date", "sortOrder", "isActive", "createdAt", "updatedAt")
VALUES ('evt_community_day', 'COMMUNITY_DAY', 'Community Day', DATE '2026-09-07', 30, true, NOW(), NOW())
ON CONFLICT ("code") DO NOTHING;
