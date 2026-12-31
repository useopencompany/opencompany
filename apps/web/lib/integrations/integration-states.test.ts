import { headers } from "next/headers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAttioIngestionState, getIntegrationStates } from "./integration-states";

vi.mock("next/headers", () => ({ headers: vi.fn() }));

function stubApi(response: Response) {
  const requests: Request[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
      requests.push(new Request(input, init));
      return response;
    }),
  );
  return requests;
}

describe("integration state reads", () => {
  beforeEach(() => {
    vi.stubEnv("OPENCOMPANY_API_ORIGIN", "https://api.example.test");
    vi.mocked(headers).mockResolvedValue(new Headers({ Cookie: "wos-session=sealed" }) as never);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("reads the shell states with the caller's session", async () => {
    const requests = stubApi(Response.json({ data: { linear: null } }));

    await expect(getIntegrationStates()).resolves.toEqual({ linear: null });
    expect(requests[0]?.url).toBe("https://api.example.test/v1/integration-states");
    expect(requests[0]?.headers.get("cookie")).toBe("wos-session=sealed");
  });

  it("reads the Attio API-key connection", async () => {
    const state = { provider: "attio", connected: true, status: "connected" };
    const requests = stubApi(Response.json({ data: { state } }));

    await expect(getAttioIngestionState()).resolves.toEqual(state);
    expect(requests[0]?.url).toBe("https://api.example.test/v1/integration-accounts/attio");
  });

  it("rejects when the API fails so callers can degrade", async () => {
    stubApi(Response.json({ error: { message: "Unavailable." } }, { status: 503 }));

    await expect(getIntegrationStates()).rejects.toThrow("Unavailable.");
  });
});
