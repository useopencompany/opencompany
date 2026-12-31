import type { PGlite } from "@electric-sql/pglite";
import { snapshotPGliteSchema } from "@opencompany/db/test-schema-snapshot";
import { captureException } from "@opencompany/observability";
import { IntegrationStatesSchema } from "@opencompany/protocol";
import { drizzle } from "drizzle-orm/pglite";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadIntegrationStates } from "./integration-states";

vi.mock("@opencompany/observability", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  captureException: vi.fn(),
}));

describe("integration states against real SQL", () => {
  let database: PGlite;
  let restoreDatabase: () => Promise<PGlite>;

  beforeAll(async () => {
    restoreDatabase = await snapshotPGliteSchema(async (database) => {
      await database.exec(`
        CREATE SCHEMA goat;
        CREATE TABLE goat.integrations (
          id text PRIMARY KEY,
          user_workos_id text NOT NULL,
          workspace_id text,
          provider text NOT NULL,
          external_id text NOT NULL,
          connection_label text,
          account_name text,
          account_email text,
          account_type text,
          status text NOT NULL DEFAULT 'connected',
          status_reason text,
          scopes jsonb NOT NULL DEFAULT '[]',
          capability_modes jsonb NOT NULL DEFAULT '{}',
          tool_modes jsonb NOT NULL DEFAULT '{}',
          last_synced_at timestamptz,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now()
        );
        INSERT INTO goat.integrations
          (id, user_workos_id, workspace_id, provider, external_id, account_name, status, updated_at)
        VALUES
          ('gint_gmail_old', 'user_1', NULL, 'gmail', 'old', 'Old', 'connected', '2026-01-01T00:00:00Z'),
          ('gint_gmail_new', 'user_1', NULL, 'gmail', 'new', 'New', 'needs_reauth', '2026-02-01T00:00:00Z'),
          ('gint_linear', 'user_1', NULL, 'linear', 'linear_mcp', 'Acme', 'connected', now()),
          ('gint_posthog', 'user_1', NULL, 'posthog', 'posthog_mcp', 'Acme', 'disconnected', now()),
          ('gint_hubspot_ws', 'user_1', 'workspace_1', 'hubspot', 'hubspot_mcp', 'Acme', 'connected', now()),
          ('gint_attio_theirs', 'user_2', NULL, 'attio', 'attio_mcp', 'Theirs', 'connected', now());
      `);
    });
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    database = await restoreDatabase();
  });

  afterEach(async () => {
    await database.close();
  });

  it("returns the caller's own primary personal connections in the wire contract", async () => {
    const states = await loadIntegrationStates("user_1", drizzle(database));

    expect(IntegrationStatesSchema.parse(states)).toEqual(states);
    expect(states.gmail).toMatchObject({
      integrationId: "gint_gmail_new",
      connected: false,
      status: "needs_reauth",
    });
    expect(states.linear).toMatchObject({ integrationId: "gint_linear", connected: true });
    for (const key of ["posthog", "hubspot", "attio", "slack", "x_account"] as const) {
      expect(states[key]).toMatchObject({
        connected: false,
        status: "not_connected",
        integrationId: null,
      });
    }
    expect(captureException).not.toHaveBeenCalled();
  });

  it("isolates a provider that fails to load", async () => {
    const db = drizzle(database);
    let reads = 0;
    const flakyDb = {
      select: (fields: never) => {
        reads += 1;
        if (reads === 1) throw new Error("connection reset");
        return db.select(fields);
      },
    };

    const states = await loadIntegrationStates("user_1", flakyDb);

    expect(states.gmail).toBeNull();
    expect(states.google_drive).toBeNull();
    expect(states.linear).toMatchObject({ integrationId: "gint_linear", connected: true });
    expect(captureException).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      event: "opencompany.api_integration_state_load_failed",
      source: "google",
    });
  });
});
