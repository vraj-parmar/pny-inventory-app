-- The two events, seeded here rather than in prisma/seed.ts.
--
-- seed.ts does not run on a Vercel build; migrations do. These are real
-- reference data the desk depends on, not sample data.
--
-- Procession Day is FIRST (2 Sep), Parade Day second (5 Sep). The date is also
-- the return-by date: everything is handed back at the end of the event day.
INSERT INTO "Event" ("id", "code", "name", "date", "sortOrder", "isActive", "updatedAt")
VALUES
  ('evt_procession_day', 'PROCESSION_DAY', 'Procession Day', DATE '2026-09-02', 10, true, NOW()),
  ('evt_parade_day',  'PARADE_DAY',  'Parade Day',  DATE '2026-09-05', 20, true, NOW())
ON CONFLICT ("code") DO NOTHING;
