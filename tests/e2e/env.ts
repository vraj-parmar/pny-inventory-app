/**
 * Where the end-to-end suite points. Defaults to the local Docker database;
 * CI overrides it to reach its service container.
 */
export const E2E_DATABASE_URL =
  process.env["E2E_DATABASE_URL"] ?? "postgresql://pny:pny@localhost:5432/pny_e2e";

export const E2E_PORT = 3100;
