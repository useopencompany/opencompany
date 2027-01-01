import { initializeDb } from "@opencompany/db/client";

const DEFAULT_POOL_MAX = 10;

// The runner and the shared packages it calls use one process-wide pool, so its size bounds
// every connection this process opens.
export { closeDb, getDb, getDbPool } from "@opencompany/db/client";

// Registers the pool before any worker runs. No connection opens until the first query, but a
// misconfigured URL or pool size fails at boot.
export function initializeRunnerDb(): void {
  initializeDb(resolveRunnerDatabaseUrl(), { max: resolvePoolMax() });
}

// The runner holds session advisory locks, so it needs a direct connection. Production must name
// it explicitly; local development shares the direct DATABASE_URL.
export function resolveRunnerDatabaseUrl(): string {
  const explicit = process.env.RUNNER_DATABASE_URL?.trim();
  if (explicit) return explicit;
  if (process.env.NODE_ENV === "production") {
    throw new Error("RUNNER_DATABASE_URL is required for the production runner database.");
  }

  const base = process.env.DATABASE_URL?.trim();
  if (!base) {
    throw new Error("RUNNER_DATABASE_URL or DATABASE_URL is required for the runner database.");
  }
  return base;
}

function resolvePoolMax(): number {
  const raw = process.env.RUNNER_DB_POOL_MAX?.trim();
  if (!raw) return DEFAULT_POOL_MAX;

  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error("RUNNER_DB_POOL_MAX must be a positive integer.");
  }
  return value;
}
