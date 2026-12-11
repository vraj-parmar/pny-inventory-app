import "dotenv/config";

/**
 * Loads .env for integration tests.
 *
 * src/lib/db.ts refuses to run under Vitest unless TEST_DATABASE_URL is set, so
 * there is no path by which these tests reach the live database.
 */
