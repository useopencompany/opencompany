import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppDataProvider } from "@/components/AppDataProvider";
import { AppShell } from "@/components/AppShell";
import { integrationStateFromRows } from "@/lib/integration-state";
import { getIntegrationStates } from "@/lib/integrations/integration-states";

const disconnectedAuth = vi.hoisted(() => async () => ({
  status: null,
  statusReason: null,
  lastValidatedAt: null,
  workspaceEngine: null,
  accountEmail: null,
  host: null,
}));

vi.mock("@opencompany/observability", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  captureException: vi.fn(),
}));
vi.mock("@opencompany/analytics/product/client", () => ({ ProductAnalyticsProvider: vi.fn() }));
vi.mock("@/components/AppDataProvider", () => ({ AppDataProvider: vi.fn() }));
vi.mock("@/components/Bots", () => ({ BotsProvider: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  currentUser: async () => ({
    authUser: { firstName: "Ana", lastName: "Ng" },
    user: { workosUserId: "user_1", email: "ana@acme.example" },
    workspace: { id: "workspace_1", name: "Acme" },
    role: "member",
    workspaces: [],
  }),
}));
vi.mock("@/lib/chat", () => ({ listCurrentUserRecentChats: async () => [] }));
vi.mock("@/lib/claude-code-auth", () => ({ loadCurrentClaudeCodeAuthSettings: disconnectedAuth }));
vi.mock("@/lib/codex-auth", () => ({ loadCurrentCodexAuthSettings: disconnectedAuth }));
vi.mock("@/lib/infisical-auth", () => ({ loadCurrentInfisicalAuthSettings: disconnectedAuth }));
vi.mock("@/lib/integrations/personal-accounts", () => ({
  getPersonalAccounts: async () => integrationStateFromRows([]).personalAccounts,
}));
vi.mock("@/lib/integrations/integration-states", () => ({ getIntegrationStates: vi.fn() }));
vi.mock("@/lib/workspace-actions", () => ({
  getWorkspaceSettingsAction: async () => ({ plan: "free", members: [] }),
}));

async function shellIntegrations() {
  const shell = await AppShell({ children: null });
  const provider = shell.props.children;
  expect(provider.type).toBe(AppDataProvider);
  return provider.props.initialData.integrations;
}

const empty = integrationStateFromRows([]);

describe("AppShell integration states", () => {
  beforeEach(() => vi.clearAllMocks());

  it("passes API states through and defaults the ones the API could not load", async () => {
    const linear = {
      ...empty.linear,
      connected: true,
      status: "connected" as const,
      integrationId: "gint_linear",
    };
    const states = Object.fromEntries(
      Object.keys(empty).map((key) => [key, null]),
    ) as unknown as Awaited<ReturnType<typeof getIntegrationStates>>;
    vi.mocked(getIntegrationStates).mockResolvedValue({ ...states, linear });

    await expect(shellIntegrations()).resolves.toEqual({ ...empty, linear });
  });

  it("still renders with empty states when the API request fails", async () => {
    vi.mocked(getIntegrationStates).mockRejectedValue(new Error("Unavailable."));

    await expect(shellIntegrations()).resolves.toEqual(empty);
  });
});
