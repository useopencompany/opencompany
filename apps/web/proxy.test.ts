import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { localHttpsRedirectUrl } from "@/lib/local-https-redirect";
import proxy, {
  hasMissingMultipartBoundary,
  isUnauthenticatedPath,
  isUntrustedAuthPagePost,
  signInRedirectUrl,
} from "./proxy";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("localHttpsRedirectUrl", () => {
  it("redirects local HTTP document requests to the configured opencompany HTTPS origin", () => {
    vi.stubEnv("OPENCOMPANY_NEXT_PUBLIC_APP_URL", "https://localhost:3443");

    const redirect = localHttpsRedirectUrl(
      request("http://localhost:3002/tasks/TASK-1?tab=run", {
        accept: "text/html",
        host: "localhost:3002",
      }),
    );

    expect(redirect?.toString()).toBe("https://localhost:3443/tasks/TASK-1?tab=run");
  });

  it("does not redirect when the request already targets the configured HTTPS host", () => {
    vi.stubEnv("OPENCOMPANY_NEXT_PUBLIC_APP_URL", "https://localhost:3443");

    const redirect = localHttpsRedirectUrl(
      request("http://localhost:3002/tasks/TASK-1", {
        accept: "text/html",
        host: "localhost:3443",
      }),
    );

    expect(redirect).toBeNull();
  });

  it("does not redirect API, RSC, or prefetch requests", () => {
    vi.stubEnv("OPENCOMPANY_NEXT_PUBLIC_APP_URL", "https://localhost:3443");

    expect(
      localHttpsRedirectUrl(
        request("http://localhost:3002/api/healthz", {
          accept: "application/json",
          host: "localhost:3002",
        }),
      ),
    ).toBeNull();
    expect(
      localHttpsRedirectUrl(
        request("http://localhost:3002/tasks/TASK-1", {
          accept: "text/html",
          host: "localhost:3002",
          rsc: "1",
        }),
      ),
    ).toBeNull();
    expect(
      localHttpsRedirectUrl(
        request("http://localhost:3002/tasks/TASK-1", {
          accept: "text/html",
          host: "localhost:3002",
          purpose: "prefetch",
        }),
      ),
    ).toBeNull();
  });

  it("does not redirect non-local configured app origins", () => {
    vi.stubEnv("OPENCOMPANY_NEXT_PUBLIC_APP_URL", "https://opencompany.example.com");

    const redirect = localHttpsRedirectUrl(
      request("http://localhost:3002/tasks/TASK-1", {
        accept: "text/html",
        host: "localhost:3002",
      }),
    );

    expect(redirect).toBeNull();
  });
});

describe("opencompany public routes", () => {
  it("allows invitation links to start authentication", () => {
    expect(isUnauthenticatedPath("/auth/invite")).toBe(true);
  });

  it("allows the custom sign-in and sign-up pages without authentication", () => {
    expect(isUnauthenticatedPath("/signin")).toBe(true);
    expect(isUnauthenticatedPath("/signup")).toBe(true);
  });

  it("allows shared chats and their attachment routes without authentication", () => {
    expect(isUnauthenticatedPath("/share/goat_chat_share_123")).toBe(true);
    // Slack fetches a workflow avatar itself, with no session to present.
    expect(isUnauthenticatedPath("/workflow-avatars/workflow_1/abc.png")).toBe(true);
    expect(
      isUnauthenticatedPath(
        "/share/goat_chat_share_123/attachments/goat_chat_msg_1/goat_chat_att_1",
      ),
    ).toBe(true);
  });

  it("allows the Stripe webhook without authentication", () => {
    expect(isUnauthenticatedPath("/api/stripe/webhook")).toBe(true);
  });

  it("lets the cron-secret-protected observability probe reach its page", () => {
    expect(isUnauthenticatedPath("/internal/observability/server-error")).toBe(true);
  });

  it("keeps normal chats behind authentication", () => {
    expect(isUnauthenticatedPath("/chat/goat_chat_123")).toBe(false);
    expect(isUnauthenticatedPath("/share")).toBe(false);
  });
});

describe("App Router form posts", () => {
  it("rejects multipart posts without a boundary before Next.js turns them into a 500", async () => {
    const response = await proxy(
      new NextRequest("https://my.opencompany.chat/", {
        method: "POST",
        headers: { "content-type": "multipart/form-data" },
        body: "",
      }),
    );

    expect(response.status).toBe(400);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("allows multipart posts with a generated boundary", () => {
    const formData = new FormData();
    formData.set("name", "opencompany");

    const request = new NextRequest("https://my.opencompany.chat/", {
      method: "POST",
      body: formData,
    });

    expect(hasMissingMultipartBoundary(request)).toBe(false);
  });

  it("rejects an opaque-origin sign-in action before Next.js turns it into a 500", async () => {
    const formData = new FormData();
    formData.set("$ACTION_ID_test", "");
    formData.set("returnPathname", "/");

    const response = await proxy(
      new NextRequest("https://my.opencompany.chat/signin", {
        method: "POST",
        headers: { origin: "null" },
        body: formData,
      }),
    );

    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("accepts the canonical origin through Vercel's forwarded host", () => {
    const request = new NextRequest("https://internal.vercel.invalid/signin", {
      method: "POST",
      headers: {
        host: "internal.vercel.invalid",
        origin: "https://my.opencompany.chat",
        "x-forwarded-host": "my.opencompany.chat",
      },
    });

    expect(isUntrustedAuthPagePost(request)).toBe(false);
  });
});

function request(url: string, headers: Record<string, string>) {
  return {
    headers: new Headers(headers),
    nextUrl: new URL(url),
  } as Parameters<typeof localHttpsRedirectUrl>[0];
}

describe("Sentry installation sign-in", () => {
  it("preserves the one-time installation parameters through sign-in", () => {
    const redirect = signInRedirectUrl(
      "https://opencompany.example/integrations/sentry/setup?installationId=install-1&code=grant-1",
    );
    expect(redirect.pathname).toBe("/signin");
    expect(redirect.searchParams.get("returnPathname")).toBe(
      "/integrations/sentry/setup?installationId=install-1&code=grant-1",
    );
  });
  it("leaves other document redirects unchanged", () => {
    expect(signInRedirectUrl("https://opencompany.example/tasks").search).toBe("");
  });
});
