import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { type Notification, Pool, type PoolClient, type PoolConfig } from "pg";
import * as legacyBillingSchema from "./legacy-billing-schema";
import * as llmBrokerSchema from "./llm-broker-schema";
import * as productSchema from "./product-schema";

export const schema = { ...legacyBillingSchema, ...llmBrokerSchema, ...productSchema };

// Every runtime talks to Postgres through node-postgres pools: persistent sockets and real
// `db.transaction(...)`. Services that hold session state across statements (LISTEN/NOTIFY,
// session advisory locks) must connect directly, not through a transaction-mode pooler.

export type PooledDb = NodePgDatabase<typeof schema>;
export type PooledDbClient = PoolClient;
export type PooledDbNotification = Notification;

export type CreatePooledDbOptions = {
  /** Max connections in the pool. Size to worker concurrency + headroom. Default 10. */
  max?: number;
  /** Close idle clients after this many ms. Default 30_000. */
  idleTimeoutMillis?: number;
  /** Fail a new connection attempt after this many ms. Default 10_000. */
  connectionTimeoutMillis?: number;
  /** Per-statement timeout (`statement_timeout`) in ms. Unset by default. */
  statementTimeoutMillis?: number;
};

export type PooledDbHandle = {
  db: PooledDb;
  pool: Pool;
  /** Drains the pool, waiting for checked-out clients to be released. */
  close: () => Promise<void>;
};

export function createPooledDb(
  databaseUrl = process.env.DATABASE_URL,
  options: CreatePooledDbOptions = {},
): PooledDbHandle {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required for database access.");
  }

  const { connectionString, ssl } = resolveSsl(databaseUrl);

  const pool = new Pool({
    connectionString,
    ssl,
    max: options.max ?? 10,
    idleTimeoutMillis: options.idleTimeoutMillis ?? 30_000,
    connectionTimeoutMillis: options.connectionTimeoutMillis ?? 10_000,
    ...(options.statementTimeoutMillis
      ? { statement_timeout: options.statementTimeoutMillis }
      : {}),
  });

  // node-postgres already discards an idle client whose connection drops. Without a listener the
  // pool's error event would instead crash the process whenever Postgres restarts.
  pool.on("error", (error) => {
    console.error("Idle Postgres client disconnected.", error.message);
  });

  const db = drizzle(pool, { schema });

  return { db, pool, close: () => pool.end() };
}

// Translate libpq `sslmode` into an explicit `pg` SSL config and drop it from the
// connection string. Recent `pg-connection-string` deprecates inferring SSL behavior
// from `sslmode` in the URL (it warns on every connection and is changing what
// `require` means); configuring `ssl` directly is stable and keeps
// libpq's "encrypt, don't verify" meaning for `sslmode=require` URLs.
function resolveSsl(databaseUrl: string): { connectionString: string; ssl: PoolConfig["ssl"] } {
  const queryIndex = databaseUrl.indexOf("?");
  if (queryIndex === -1) {
    return { connectionString: databaseUrl, ssl: undefined };
  }

  const params = new URLSearchParams(databaseUrl.slice(queryIndex + 1));
  const sslmode = params.get("sslmode");
  params.delete("sslmode");
  const rest = params.toString();
  const connectionString = rest
    ? `${databaseUrl.slice(0, queryIndex)}?${rest}`
    : databaseUrl.slice(0, queryIndex);

  return { connectionString, ssl: sslForMode(sslmode) };
}

function sslForMode(mode: string | null): PoolConfig["ssl"] {
  switch (mode) {
    case "verify-ca":
    case "verify-full":
      return { rejectUnauthorized: true };
    case "require":
    case "prefer":
      // libpq `require` encrypts without verifying the certificate chain.
      return { rejectUnauthorized: false };
    default:
      // No / `disable` / `allow`: let pg connect without TLS (local Postgres).
      return undefined;
  }
}
