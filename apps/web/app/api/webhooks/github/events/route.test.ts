import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./route";

describe("POST /api/webhooks/github/events relay", () => {
  beforeEach(() => vi.stubEnv("OPENCOMPANY_API_ORIGIN", "https://api.example.test"));

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("streams the signed delivery to the canonical GitHub ingress", async () => {
    let upstream: Request | null = null;
    let upstreamBody: string | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
        upstream = input instanceof Request ? input : new Request(input, init);
        upstreamBody = await upstream.text();
        return Response.json({ ok: true });
      }),
    );

    const rawBody = JSON.stringify({ action: "opened", installation: { id: 7 } });
    const response = await POST(
      new Request("https://my.opencompany.chat/api/webhooks/github/events", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-github-delivery": "delivery_1",
          "x-github-event": "pull_request",
          "x-hub-signature-256": "sha256=abc",
        },
        body: rawBody,
      }),
    );

    expect(response.status).toBe(200);
    const request = upstream as unknown as Request;
    expect(new URL(request.url).href).toBe("https://api.example.test/webhooks/github");
    expect(request.headers.get("x-github-delivery")).toBe("delivery_1");
    expect(request.headers.get("x-github-event")).toBe("pull_request");
    expect(request.headers.get("x-hub-signature-256")).toBe("sha256=abc");
    expect(upstreamBody).toBe(rawBody);
  });
});
