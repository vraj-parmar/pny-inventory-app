-- Put the two events back after the reset.
--
-- 20260823030000_seed_events already ran, so its INSERT will never fire again,
-- and the reset emptied the table it filled. The events are reference data the
-- desk cannot work without — a person with no event has nothing to collect —
-- so they are restored by migration rather than by a seed script, because a
-- seed script does not run on a Vercel build and migrations do.
--
-- Procession Day is first (2 Sep), Parade Day second (5 Sep). The date is also
-- the return-by date: everything is handed back at the end of the event day.

INSERT INTO "Event" ("id", "code", "name", "date", "sortOrder", "isActive", "createdAt", "updatedAt")
VALUES
  ('evt_procession_day', 'PROCESSION_DAY', 'Procession Day', DATE '2026-09-02', 10, true, NOW(), NOW()),
  ('evt_parade_day',  'PARADE_DAY',  'Parade Day',  DATE '2026-09-05', 20, true, NOW(), NOW())
ON CONFLICT ("code") DO NOTHING;
