import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("initializeRunnerDb", () => {
  let runnerDb: typeof import("./db");

  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv("RUNNER_DATABASE_URL", undefined);
    vi.stubEnv("DATABASE_URL", undefined);
    vi.stubEnv("RUNNER_DB_POOL_MAX", undefined);
    runnerDb = await import("./db");
  });

  afterEach(async () => {
    await runnerDb.closeDb();
    vi.unstubAllEnvs();
  });

  it("shares one pool between the runner and the shared packages", async () => {
    vi.stubEnv("RUNNER_DATABASE_URL", "postgresql://runner.example/app");
    vi.stubEnv("DATABASE_URL", "postgresql://default.example/app");
    vi.stubEnv("RUNNER_DB_POOL_MAX", "4");

    runnerDb.initializeRunnerDb();

    const shared = await import("@opencompany/db/client");
    expect(shared.getDb()).toBe(runnerDb.getDb());
    expect(shared.getDbPool().options).toMatchObject({
      connectionString: "postgresql://runner.example/app",
      max: 4,
    });
  });

  it("falls back to DATABASE_URL in development", () => {
    vi.stubEnv("DATABASE_URL", "postgresql://default.example/app");

    runnerDb.initializeRunnerDb();

    expect(runnerDb.getDbPool().options.connectionString).toBe("postgresql://default.example/app");
  });

  it("requires RUNNER_DATABASE_URL in production", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", "postgresql://default.example/app");

    expect(() => runnerDb.initializeRunnerDb()).toThrow(/RUNNER_DATABASE_URL is required/);
  });

  it("throws when neither URL is set", () => {
    expect(() => runnerDb.initializeRunnerDb()).toThrow(/RUNNER_DATABASE_URL or DATABASE_URL/);
  });

  it.each(["abc", "0"])("rejects RUNNER_DB_POOL_MAX=%s", (max) => {
    vi.stubEnv("DATABASE_URL", "postgresql://default.example/app");
    vi.stubEnv("RUNNER_DB_POOL_MAX", max);

    expect(() => runnerDb.initializeRunnerDb()).toThrow(/RUNNER_DB_POOL_MAX/);
  });
});
