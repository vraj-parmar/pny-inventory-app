import "dotenv/config";
import path from "node:path";

import { defineConfig } from "prisma/config";

// Prisma reads this file from .config/ (its supported config folder) and
// resolves the paths below from here, so they are anchored to the root.
const ROOT = path.resolve(__dirname, "..");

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
  schema: path.join(ROOT, "prisma/schema.prisma"),
  migrations: {
    path: path.join(ROOT, "prisma/migrations"),
    seed: "tsx prisma/seed/users.ts",
  },
  datasource: {
    url: process.env["DIRECT_DATABASE_URL"] ?? process.env["DATABASE_URL"],
  },
});
