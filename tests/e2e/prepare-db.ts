import { execFileSync } from "node:child_process";

import { Client } from "pg";

import { E2E_DATABASE_URL } from "./env";

/**
 * Runs once before the suite, as the first half of the web server command
 * (Playwright starts the web server before any global setup, so the database
 * has to be ready before `next dev` serves its first request): a fresh, known
 * database every run.
 *
 * Creates `pny_e2e` if it does not exist, wipes and re-migrates it, then loads
 * the catalogue, the demo users and the synthetic scenarios (SIDs 99xxx).
 * Nothing here can touch `pny_dev` or `pny_test`: every child process gets the
 * e2e URL explicitly, overriding whatever `.env` says.
 */
async function prepare(): Promise<void> {
  const url = new URL(E2E_DATABASE_URL);
  const database = url.pathname.slice(1);
  if (database !== "pny_e2e") {
    throw new Error(`Refusing to reset "${database}": the e2e database must be pny_e2e.`);
  }

  // CREATE DATABASE cannot run inside the target database, so connect to the
  // server's maintenance database.
  const admin = new URL(E2E_DATABASE_URL);
  admin.pathname = "/postgres";
  const client = new Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    const exists = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [database]);
    if (exists.rowCount === 0) await client.query(`CREATE DATABASE ${database}`);
  } finally {
    await client.end();
  }

  const env = {
    ...process.env,
    DATABASE_URL: E2E_DATABASE_URL,
    DIRECT_DATABASE_URL: E2E_DATABASE_URL,
    NODE_ENV: "development" as const,
  };
  const run = (command: string, args: string[]) =>
    execFileSync(command, args, { env, stdio: ["ignore", "ignore", "inherit"] });

  run("npx", ["prisma", "migrate", "reset", "--force"]);
  run("npx", ["tsx", "prisma/seed/catalogue.ts", "import", "props"]);
  run("npx", ["tsx", "prisma/seed/catalogue.ts", "import", "costumes"]);
  run("npx", ["tsx", "prisma/seed/users.ts"]);
  run("npx", ["tsx", "prisma/seed/scenarios.ts"]);

  // Test fixture, e2e database only: deep stock, so tests running one after
  // another never compete for the same few units. The demo catalogue holds
  // just two wooden thrones, and several scenario boxes contain one, so
  // without this the third collection of a run is refused for stock, which is
  // the app behaving correctly but not what those tests are about.
  // README images keep the real demo stock, so no screenshot shows a
  // fixture's numbers ("of 500 total").
  if (process.env["README_IMAGES"]) return;
  const db = new Client({ connectionString: E2E_DATABASE_URL });
  await db.connect();
  try {
    await db.query('UPDATE "Item" SET "totalQty" = GREATEST("totalQty", 500)');
  } finally {
    await db.end();
  }
}

prepare().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
