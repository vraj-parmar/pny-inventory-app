import path from "node:path";

import { defineConfig, devices } from "@playwright/test";

import { E2E_DATABASE_URL, E2E_PORT } from "./env";

/** The repository root: Playwright resolves paths from this file's folder. */
const ROOT = path.resolve(__dirname, "../..");

/**
 * End-to-end tests: a real browser against `next dev` and a real database.
 *
 * `next dev` because the tests sign in through the development-only sign-in,
 * which a production build cannot enable. Its own port, database and build
 * folder, so it can run beside a developer's server without touching it.
 *
 * Run with `npm run test:e2e`, which points Playwright at this file.
 */
export default defineConfig({
  testDir: ".",
  // Results and reports at the repository root, where .gitignore expects them.
  outputDir: path.join(ROOT, "test-results"),
  // One shared database: run in order, one at a time.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env["CI"],
  retries: process.env["CI"] ? 1 : 0,
  timeout: 60_000,
  reporter: process.env["CI"]
    ? [["list"], ["html", { open: "never", outputFolder: path.join(ROOT, "playwright-report") }]]
    : "list",
  use: {
    baseURL: `http://localhost:${E2E_PORT}`,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `npx tsx tests/e2e/prepare-db.ts && npx next dev --turbopack -p ${E2E_PORT}`,
    cwd: ROOT,
    url: `http://localhost:${E2E_PORT}/sign-in`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      DATABASE_URL: E2E_DATABASE_URL,
      DIRECT_DATABASE_URL: E2E_DATABASE_URL,
      DEV_SIGN_IN: "true",
      NEXT_DIST_DIR: ".next-e2e",
      AUTH_URL: `http://localhost:${E2E_PORT}`,
      NEXTAUTH_URL: `http://localhost:${E2E_PORT}`,
      AUTH_SECRET: process.env["AUTH_SECRET"] ?? "e2e-only-not-a-secret",
      // Mail and the Sheet stay off: unset means "skip and say so".
      SMTP_HOST: "",
    },
  },
});
