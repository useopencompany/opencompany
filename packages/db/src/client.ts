import {
  type CreatePooledDbOptions,
  createPooledDb,
  type PooledDb,
  type PooledDbHandle,
  schema,
} from "./pool";

let handle: PooledDbHandle | undefined;

function getDatabaseUrl() {
  const resolved = process.env.DATABASE_URL?.trim() || process.env.API_DATABASE_URL?.trim();
  if (!resolved) {
    throw new Error("DATABASE_URL or API_DATABASE_URL is required for database access.");
  }

  return resolved;
}

/**
 * Configures the process-wide pool behind `getDb`. Long-lived services call this at boot so
 * shared helpers that default to `getDb()` use the service's own URL and pool limits.
 */
export function initializeDb(
  databaseUrl: string,
  options: CreatePooledDbOptions = {},
): PooledDbHandle {
  if (handle) throw new Error("The process database pool is already initialized.");
  handle = createPooledDb(databaseUrl, options);
  return handle;
}

function getHandle(): PooledDbHandle {
  handle ??= createPooledDb(getDatabaseUrl());
  return handle;
}

export function getDb(): PooledDb {
  return getHandle().db;
}

export function getDbPool(): PooledDbHandle["pool"] {
  return getHandle().pool;
}

/**
 * Drains the process-wide pool. The closed pool stays registered, so late work fails instead of
 * silently opening a second pool during shutdown.
 */
export async function closeDb(): Promise<void> {
  if (!handle || handle.pool.ending) return;
  await handle.close();
}

export { schema };
