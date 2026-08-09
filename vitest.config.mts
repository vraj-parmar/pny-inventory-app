import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // Native tsconfig `paths` resolution — no plugin needed.
    tsconfigPaths: true,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "tests/**/*.test.ts"],
    setupFiles: ["tests/setup.ts"],
    // Database-backed tests share one Neon branch, so they must not race.
    fileParallelism: false,
    // Lock-contention tests deliberately wait on each other.
    testTimeout: 20_000,
  },
});
