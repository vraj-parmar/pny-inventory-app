import "dotenv/config";
import { defineConfig } from "prisma/config";

/**
 * Prisma CLI configuration (migrate, studio, db pull/push).
 *
 * The CLI uses the DIRECT connection, never the pooler — migrations cannot run
 * through a connection pooler. The application itself uses the pooled
 * DATABASE_URL via PrismaClient at runtime (see src/lib/db.ts).
 *
 * Falls back to DATABASE_URL so a plain local Postgres, which has no separate
 * direct endpoint, works without extra configuration.
 */
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed/users.ts",
  },
  datasource: {
    url: process.env["DIRECT_DATABASE_URL"] ?? process.env["DATABASE_URL"],
  },
});
