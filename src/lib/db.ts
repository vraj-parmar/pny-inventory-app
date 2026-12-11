import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "@/generated/prisma/client";

/**
 * Runtime database client.
 *
 * Uses the POOLED connection (DATABASE_URL). Migrations use the direct
 * connection instead, configured separately in .config/prisma.ts — migrations
 * cannot run through a connection pooler.
 *
 * Prisma 7 removed the bundled query engine, so a driver adapter is required.
 * We use node-postgres over the Neon pooler rather than Neon's serverless
 * WebSocket driver: this app leans heavily on interactive transactions with
 * `SELECT ... FOR UPDATE` row locks (docs/spec/16-architecture.md), and plain TCP
 * through pgbouncer is the simpler, better-proven path for that on Vercel's
 * Node runtime.
 */

/**
 * Under Vitest, refuse to run against anything but TEST_DATABASE_URL.
 *
 * Integration tests write audit rows, and the audit log is append-only by
 * design — a test run against the live database leaves permanent litter that
 * cannot be cleaned up. Falling back to DATABASE_URL when TEST_DATABASE_URL is
 * unset would make that failure silent, so this throws instead.
 *
 * TEST_DATABASE_URL points at a separate Neon branch.
 */
function resolveConnectionString(): string {
  const isTest = process.env["VITEST"] === "true" || process.env["VITEST"] === "1";

  if (isTest) {
    const testUrl = process.env["TEST_DATABASE_URL"];
    if (!testUrl) {
      throw new Error(
        "TEST_DATABASE_URL is not set. Tests must not run against the live database — see .env.example",
      );
    }
    return testUrl;
  }

  const connectionString = process.env["DATABASE_URL"];
  if (!connectionString) {
    // Fail loudly at startup rather than at the first query. A missing database
    // URL must never degrade into a half-working app.
    throw new Error(
      "DATABASE_URL is not set. Copy .env.example to .env and fill it in — see docs/spec/18-operations-runbook.md",
    );
  }
  return connectionString;
}

function createPrismaClient(): PrismaClient {
  const connectionString = resolveConnectionString();

  const adapter = new PrismaPg({
    connectionString,
    // Each serverless instance keeps its own pool, and Neon's pooler already
    // fans out to the database. A small per-instance pool avoids many warm
    // instances collectively exhausting the pooler's client slots.
    max: 5,
    // A desk volunteer should get a fast, clear failure rather than a spinner.
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
  });

  return new PrismaClient({
    adapter,
    /**
     * Prisma's defaults here are `maxWait: 2s, timeout: 5s`, which are tuned
     * for a database on the same machine, not a pooled one across a network.
     *
     * `maxWait` is time spent waiting for a free connection BEFORE the
     * transaction starts. Two seconds is easily exceeded when Neon's compute is
     * cold or the pooler is busy, and the failure surfaces as "Unable to start
     * a transaction in the given time" — which reads like a deadlock and is
     * really just queueing. That produced flaky failures under sustained load.
     *
     * `timeout` bounds the transaction once running, so a genuinely stuck
     * row-lock still fails rather than holding a connection open forever. It is
     * raised, not removed.
     */
    transactionOptions: {
      maxWait: 15_000,
      timeout: 20_000,
    },
    /**
     * `PRISMA_LOG_QUERIES=1` prints every statement, for counting queries per
     * route.
     *
     * Opt-in and off by default: it is genuinely noisy, and on a page that
     * issues eight queries the log is longer than the page. But "how many
     * queries does this route actually run" is not answerable by reading the
     * code — a service that looks like one call can be five — and optimising
     * without measuring is how you spend a day on the wrong query.
     */
    log:
      process.env["PRISMA_LOG_QUERIES"] === "1"
        ? ["query", "warn", "error"]
        : process.env.NODE_ENV === "development"
          ? ["warn", "error"]
          : ["error"],
  });
}

// Next.js dev server hot-reloads modules, which would otherwise create a new
// pool on every edit until the database refuses connections.
const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const db: PrismaClient = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = db;
}
