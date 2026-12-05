import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mintCodingWorkspaceAccess } from "./coding-workspace-runtime";
import { STRICT_TRANSPORT_SECURITY } from "./coding-workspace-runtime-transport";
import { verifyDictationTicket } from "./dictation-auth";
import { startInfisicalAuthFlow } from "./infisical-auth";
import { getSandboxLifecycleStatus, killSandbox } from "./sandbox";
import { createServer } from "./server";

vi.mock("./coding-workspace-runtime", async (importOriginal) => {
  const original = await importOriginal<typeof import("./coding-workspace-runtime")>();
  return {
    ...original,
    mintCodingWorkspaceAccess: vi.fn(async () => ({
      ticket: "ticket_1",
      expiresAt: 60_000,
      sandboxStatus: "sleeping",
    })),
  };
});

vi.mock("./sandbox", () => ({
  getSandboxLifecycleStatus: vi.fn(async () => "running"),
  killSandbox: vi.fn(async () => true),
}));

vi.mock("./infisical-auth", () => ({
  completeInfisicalAuthFlow: vi.fn(async () => null),
  startInfisicalAuthFlow: vi.fn(async () => ({
    id: "ginff_eu",
    status: "link_ready",
    loginUrl: "https://eu.infisical.com/login?callback_port=23456",
    statusReason: null,
    expiresAt: "2026-08-07T09:00:00.000Z",
  })),
}));

const env = {
  internalToken: "internal-secret",
  streamTokenSecret: "stream-secret",
  apiOrigin: "http://localhost:3001",
  apiInternalToken: "api-internal-secret",
  vercelAiGatewayApiKey: "gateway",
  openaiCodexApiKey: undefined,
  openaiApiKey: "openai",
  dictationRealtimeModel: undefined,
  dictationFinalModel: undefined,
  exaApiKey: undefined,
  browserEnabled: false,
  codexE2bTemplates: { small: undefined, standard: undefined, large: undefined },
  sandboxNamespace: "test",
  codexTimeoutMs: 1_200_000,
  codexModel: "gpt-5.5",
  codexChatIdleTimeoutMs: 1_800_000,
  jobLeaseTtlMs: 300_000,
  taskWorkerEnabled: false,
  codexChatSelfHealEnabled: true,
  workerConcurrency: 2,
  port: 3040,
  allowedOrigins: ["https://app.example.com"],
  instanceId: "runner-test",
};
const workerEnv = {
  ...env,
  taskWorkerEnabled: true,
};

const servers: Array<ReturnType<typeof createServer>> = [];

afterEach(async () => {
  await Promise.all(servers.map((server) => server.close()));
  servers.length = 0;
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("runner server CORS", () => {
  it("reports the production environment when the observability override is blank", async () => {
    vi.stubEnv("OBSERVABILITY_ENV", "");
    vi.stubEnv("NODE_ENV", "production");
    const server = createServer(env);
    servers.push(server);

    const response = await server.inject({ method: "GET", url: "/healthz" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ environment: "production" });
  });

  it("allows configured origins", async () => {
    const server = createServer(env);
    servers.push(server);

    const response = await server.inject({
      method: "GET",
      url: "/healthz",
      headers: { origin: "https://app.example.com" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["access-control-allow-origin"]).toBe("https://app.example.com");
    expect(response.headers.vary).toBe("Origin");
    expect(response.json()).toMatchObject({
      capabilities: {
        acpToolsMcp: "v3",
        personalSkillsAuthorization: "v1",
        personalPluginsAuthorization: "v1",
      },
    });
  });

  it("does not set CORS headers for unexpected origins", async () => {
    const server = createServer(env);
    servers.push(server);

    const response = await server.inject({
      method: "GET",
      url: "/healthz",
      headers: { origin: "https://evil.example.com" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

describe("runner HSTS", () => {
  // inject() bypasses the HTTP server factory that sets the header, so these tests listen.
  async function requestHeaders(path: string, host: string) {
    const server = createServer({ ...env, previewBaseDomain: "work.example.test" });
    servers.push(server);
    await server.listen({ host: "127.0.0.1", port: 0 });
    const { port } = server.server.address() as AddressInfo;
    return new Promise<{ status: number; headers: http.IncomingHttpHeaders }>((resolve, reject) => {
      http
        .get({ host: "127.0.0.1", port, path, headers: { host } }, (response) => {
          response.resume();
          resolve({ status: response.statusCode ?? 0, headers: response.headers });
        })
        .on("error", reject);
    });
  }

  it("sends HSTS on runner routes, unknown routes and preview replies", async () => {
    const health = await requestHeaders("/healthz", "runner.example.test");
    const missing = await requestHeaders("/missing", "work.example.test");
    const preview = await requestHeaders("/", "not-a-capability.work.example.test");

    expect([health.status, missing.status, preview.status]).toEqual([200, 404, 502]);
    for (const response of [health, missing, preview]) {
      expect(response.headers["strict-transport-security"]).toBe(STRICT_TRANSPORT_SECURITY);
    }
    expect(health.headers["x-frame-options"]).toBeUndefined();
  });
});

describe("runner execution transport surface", () => {
  it("does not expose the retired web-MCP artifact publication adapter", async () => {
    const server = createServer(env);
    servers.push(server);

    const response = await server.inject({
      method: "POST",
      url: "/internal/goat/chat-artifacts/publish",
      headers: { authorization: `Bearer ${env.internalToken}` },
    });

    expect(response.statusCode).toBe(404);
  });
});

describe("retired Slack bot dispatch", () => {
  it("requires internal auth and rejects legacy bot commands", async () => {
    const server = createServer(workerEnv);
    servers.push(server);
    const request = {
      method: "POST" as const,
      url: "/internal/goat/slack-bot/events",
      payload: { kind: "mention" },
    };
    expect((await server.inject(request)).statusCode).toBe(401);
    expect(
      (
        await server.inject({
          ...request,
          headers: { authorization: `Bearer ${workerEnv.internalToken}` },
        })
      ).statusCode,
    ).toBe(410);
  });
});

describe("opencompany action standing permissions", () => {
  it("requires internal auth and forwards an actor-scoped command", async () => {
    const alwaysAllow = vi.fn(async () => ({ changed: true }));
    const server = createServer(workerEnv, { actionPermissions: { alwaysAllow } });
    servers.push(server);
    const payload = {
      userWorkosId: "user_1",
      workspaceId: "workspace_1",
      actionId: "gmail.send_email",
    };

    const unauthorized = await server.inject({
      method: "POST",
      url: "/internal/goat/actions/always-allow",
      payload,
    });
    expect(unauthorized.statusCode).toBe(401);

    const response = await server.inject({
      method: "POST",
      url: "/internal/goat/actions/always-allow",
      headers: { authorization: `Bearer ${workerEnv.internalToken}` },
      payload,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, changed: true });
    expect(alwaysAllow).toHaveBeenCalledWith(payload);
  });
});

describe("opencompany Infisical authentication", () => {
  it("passes an allowlisted EU host to the auth flow", async () => {
    const server = createServer(env);
    servers.push(server);

    const response = await server.inject({
      method: "POST",
      url: "/internal/goat/infisical-auth/start",
      headers: { authorization: `Bearer ${env.internalToken}` },
      payload: {
        workspaceId: "workspace_1",
        requestedByWorkosId: "user_1",
        host: "https://eu.infisical.com",
      },
    });

    expect(response.statusCode).toBe(200);
    expect(startInfisicalAuthFlow).toHaveBeenCalledWith({
      workspaceId: "workspace_1",
      requestedByWorkosId: "user_1",
      host: "https://eu.infisical.com",
      env,
    });
  });

  it("rejects an untrusted Infisical host before starting a sandbox", async () => {
    const server = createServer(env);
    servers.push(server);

    const response = await server.inject({
      method: "POST",
      url: "/internal/goat/infisical-auth/start",
      headers: { authorization: `Bearer ${env.internalToken}` },
      payload: {
        workspaceId: "workspace_1",
        requestedByWorkosId: "user_1",
        host: "https://evil.example",
      },
    });

    expect(response.statusCode).toBe(400);
    expect(startInfisicalAuthFlow).not.toHaveBeenCalled();
  });

  it("keeps omitted hosts on US during a rolling deployment", async () => {
    const server = createServer(env);
    servers.push(server);

    const response = await server.inject({
      method: "POST",
      url: "/internal/goat/infisical-auth/start",
      headers: { authorization: `Bearer ${env.internalToken}` },
      payload: {
        workspaceId: "workspace_1",
        requestedByWorkosId: "user_1",
      },
    });

    expect(response.statusCode).toBe(200);
    expect(startInfisicalAuthFlow).toHaveBeenCalledWith(
      expect.objectContaining({ host: "https://app.infisical.com" }),
    );
  });
});

describe("opencompany coding workspace access", () => {
  it("rejects missing owner claims", async () => {
    const server = createServer(env);
    servers.push(server);

    const response = await server.inject({
      method: "POST",
      url: "/internal/goat/coding-workspaces/sessions/runtime_1/runtime-access",
      headers: { authorization: `Bearer ${env.internalToken}` },
    });

    expect(response.statusCode).toBe(400);
    expect(mintCodingWorkspaceAccess).not.toHaveBeenCalled();
  });

  it("requires internal auth and passes the claimed owner to ticket minting", async () => {
    const server = createServer(env);
    servers.push(server);

    const unauthorized = await server.inject({
      method: "POST",
      url: "/internal/goat/coding-workspaces/sessions/runtime_1/runtime-access",
      payload: { userWorkosId: "user_1" },
    });
    expect(unauthorized.statusCode).toBe(401);

    const response = await server.inject({
      method: "POST",
      url: "/internal/goat/coding-workspaces/sessions/runtime_1/runtime-access",
      headers: { authorization: `Bearer ${env.internalToken}` },
      payload: { userWorkosId: "user_1" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      ticket: "ticket_1",
      sandboxStatus: "sleeping",
    });
    expect(mintCodingWorkspaceAccess).toHaveBeenCalledWith({
      codingSessionId: "runtime_1",
      userWorkosId: "user_1",
      env,
    });
  });

  it("keeps forwarding legacy session ids during rolling deployments", async () => {
    const server = createServer(env);
    servers.push(server);

    const response = await server.inject({
      method: "POST",
      url: "/internal/goat/coding-workspaces/sessions/goat_codex_chat_1/runtime-access",
      headers: { authorization: `Bearer ${env.internalToken}` },
      payload: { userWorkosId: "user_1" },
    });

    expect(response.statusCode).toBe(200);
    expect(mintCodingWorkspaceAccess).toHaveBeenCalledWith({
      codingSessionId: "goat_codex_chat_1",
      userWorkosId: "user_1",
      env,
    });
  });
});

describe("opencompany dictation access", () => {
  it("requires internal auth and returns an owner-bound ticket", async () => {
    const server = createServer(env);
    servers.push(server);

    const unauthorized = await server.inject({
      method: "POST",
      url: "/internal/goat/dictation/access",
      payload: { userWorkosId: "user_1" },
    });
    expect(unauthorized.statusCode).toBe(401);

    const missingOwner = await server.inject({
      method: "POST",
      url: "/internal/goat/dictation/access",
      headers: { authorization: `Bearer ${env.internalToken}` },
    });
    expect(missingOwner.statusCode).toBe(400);

    const response = await server.inject({
      method: "POST",
      url: "/internal/goat/dictation/access",
      headers: { authorization: `Bearer ${env.internalToken}` },
      payload: { userWorkosId: "user_1" },
    });

    expect(response.statusCode).toBe(200);
    const body = response.json() as { ticket: string; expiresAt: number };
    expect(body.expiresAt).toBeGreaterThan(Date.now());
    expect(
      verifyDictationTicket({
        ticket: body.ticket,
        secret: env.streamTokenSecret,
      }),
    ).toMatchObject({ userWorkosId: "user_1" });
  });
});

describe("internal opencompany Codex sandbox status endpoint", () => {
  it("returns the E2B sandbox lifecycle status", async () => {
    vi.mocked(getSandboxLifecycleStatus).mockResolvedValue("sleeping");
    const server = createServer(workerEnv);
    servers.push(server);

    const response = await server.inject({
      method: "GET",
      url: "/internal/goat/codex-chat/sandboxes/sbx_123/status",
      headers: { authorization: `Bearer ${workerEnv.internalToken}` },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, status: "sleeping" });
    expect(getSandboxLifecycleStatus).toHaveBeenCalledWith("sbx_123");
  });
});

describe("internal opencompany Codex sandbox kill endpoint", () => {
  it("kills the E2B sandbox", async () => {
    const server = createServer(workerEnv);
    servers.push(server);

    const response = await server.inject({
      method: "DELETE",
      url: "/internal/goat/codex-chat/sandboxes/sbx_123",
      headers: { authorization: `Bearer ${workerEnv.internalToken}` },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, killed: true });
    expect(killSandbox).toHaveBeenCalledWith("sbx_123");
  });

  it("rejects unauthenticated kills", async () => {
    const server = createServer(workerEnv);
    servers.push(server);

    const response = await server.inject({
      method: "DELETE",
      url: "/internal/goat/codex-chat/sandboxes/sbx_123",
    });

    expect(response.statusCode).toBeGreaterThanOrEqual(400);
    expect(killSandbox).not.toHaveBeenCalled();
  });
});
