import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Client = typeof import("./client");

describe("process database pool", () => {
  let client: Client;

  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv("DATABASE_URL", undefined);
    vi.stubEnv("API_DATABASE_URL", undefined);
    client = await import("./client");
  });

  afterEach(async () => {
    await client.closeDb();
    vi.unstubAllEnvs();
  });

  it("uses API_DATABASE_URL when the API runtime does not ship DATABASE_URL", () => {
    vi.stubEnv("API_DATABASE_URL", "postgresql://api.example/opencompany");

    expect(client.getDbPool().options.connectionString).toBe(
      "postgresql://api.example/opencompany",
    );
  });

  it("keeps DATABASE_URL as the default when both runtime variables exist", () => {
    vi.stubEnv("DATABASE_URL", "postgresql://default.example/opencompany");
    vi.stubEnv("API_DATABASE_URL", "postgresql://api.example/opencompany");

    expect(client.getDbPool().options.connectionString).toBe(
      "postgresql://default.example/opencompany",
    );
  });

  it("rejects a missing database URL", () => {
    expect(() => client.getDb()).toThrow(/DATABASE_URL or API_DATABASE_URL/);
  });

  it("serves getDb from the pool a service initialized, ahead of the environment", () => {
    vi.stubEnv("DATABASE_URL", "postgresql://default.example/opencompany");

    const handle = client.initializeDb("postgresql://service.example/opencompany", { max: 3 });

    expect(client.getDb()).toBe(handle.db);
    expect(client.getDbPool()).toBe(handle.pool);
    expect(handle.pool.options).toMatchObject({
      connectionString: "postgresql://service.example/opencompany",
      max: 3,
    });
  });

  it("refuses to replace a pool that is already serving queries", () => {
    vi.stubEnv("DATABASE_URL", "postgresql://default.example/opencompany");
    client.getDb();

    expect(() => client.initializeDb("postgresql://service.example/opencompany")).toThrow(
      /already initialized/,
    );
  });

  it("closes once and keeps late work from opening another pool", async () => {
    const { pool } = client.initializeDb("postgresql://service.example/opencompany");

    await client.closeDb();
    await client.closeDb();

    expect(client.getDbPool()).toBe(pool);
    await expect(client.getDbPool().query("select 1")).rejects.toThrow(/after calling end/);
  });

  it("survives an idle client losing its connection", () => {
    const { pool } = client.initializeDb("postgresql://service.example/opencompany");
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    expect(() => pool.emit("error", new Error("terminated"), {} as never)).not.toThrow();
    expect(log).toHaveBeenCalledWith("Idle Postgres client disconnected.", "terminated");
    log.mockRestore();
  });
});
