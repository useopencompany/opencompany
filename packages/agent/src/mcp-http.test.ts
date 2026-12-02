import { createMcpHandler } from "mcp-handler";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMcpService } from "./mcp-http";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("API-owned MCP service", () => {
  it("challenges missing bearer tokens against the public forwarded resource", async () => {
    vi.stubEnv("OPENCOMPANY_AUTHKIT_DOMAIN", "https://example.authkit.app");
    const response = await createMcpService({ gatewayApiKey: "gateway_test" }).handle(
      new Request("http://api.internal/mcp", {
        headers: {
          "x-forwarded-host": "app.example.test",
          "x-forwarded-proto": "https",
        },
      }),
    );

    expect(response.status).toBe(401);
    expect(response.headers.get("WWW-Authenticate")).toContain(
      'resource_metadata="https://app.example.test/.well-known/oauth-protected-resource/mcp"',
    );
  });

  it("reports missing AuthKit configuration before authentication", async () => {
    vi.stubEnv("OPENCOMPANY_AUTHKIT_DOMAIN", "");
    const response = await createMcpService({ gatewayApiKey: "gateway_test" }).handle(
      new Request("https://app.example.test/mcp"),
    );
    expect(response.status).toBe(503);
  });

  it("does not reject after a client closes a pending response", async () => {
    let finishTool: (() => void) | undefined;
    const toolFinished = new Promise<void>((resolve) => {
      finishTool = resolve;
    });
    const handler = createMcpHandler(
      (server) => {
        server.registerTool("slow", {}, async () => {
          await toolFinished;
          return { content: [{ type: "text", text: "done" }] };
        });
      },
      { serverInfo: { name: "disconnect-test", version: "0.1.0" } },
      { basePath: "", disableSse: true },
    );

    let unhandledRejection: unknown;
    const onUnhandledRejection = (error: unknown) => {
      unhandledRejection = error;
    };
    process.on("unhandledRejection", onUnhandledRejection);

    try {
      const response = await handler(
        new Request("https://example.test/mcp", {
          method: "POST",
          headers: {
            accept: "application/json, text/event-stream",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "slow", arguments: {} },
          }),
        }),
      );

      expect(response.status).toBe(200);
      await response.body?.cancel();
      finishTool?.();
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(unhandledRejection).toBeUndefined();
    } finally {
      process.off("unhandledRejection", onUnhandledRejection);
      finishTool?.();
    }
  });
});
