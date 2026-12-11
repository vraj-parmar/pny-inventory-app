import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

/**
 * Unit tests (beside the code in src/) and integration tests (tests/integration,
 * against a real Postgres). Run with `npm test`, which points Vitest at this
 * file. Paths below are relative to the repository root.
 */

export default defineConfig({
  root: fileURLToPath(new URL("..", import.meta.url)),
  resolve: {
    // Native tsconfig `paths` resolution — no plugin needed.
    tsconfigPaths: true,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "tests/integration/**/*.test.ts"],
    setupFiles: ["tests/integration/support/setup.ts"],
    // Database-backed tests share one database, so they must not race.
    fileParallelism: false,
    // Lock-contention tests deliberately wait on each other.
    testTimeout: 20_000,
  },
});
