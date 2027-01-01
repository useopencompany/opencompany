import { drizzle } from "drizzle-orm/node-postgres";
import type { PooledDb } from "./pool";

type TestQuery = (statement: string, params: unknown[]) => Promise<{ rows: unknown[] }>;

/** Runs Drizzle's node-postgres driver over a fake query function, including begin and commit. */
export function createQueryDb(query: TestQuery): PooledDb {
  return drizzle({
    query: (config: string | { text: string }, params: unknown[] = []) =>
      query(typeof config === "string" ? config : config.text, params),
  } as never) as unknown as PooledDb;
}
