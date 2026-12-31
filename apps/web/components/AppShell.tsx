import { ProductAnalyticsProvider } from "@opencompany/analytics/product/client";
import type { ReactNode } from "react";
import { AppDataProvider, type AppInitialData } from "@/components/AppDataProvider";
import { BotsProvider } from "@/components/Bots";
import { loadOptionalAppShellData } from "@/lib/app-shell-loader";
import { currentUser } from "@/lib/auth";
import { listCurrentUserRecentChats } from "@/lib/chat";
import { loadCurrentClaudeCodeAuthSettings } from "@/lib/claude-code-auth";
import { loadCurrentCodexAuthSettings } from "@/lib/codex-auth";
import { featureFlagsFromUser } from "@/lib/feature-flags";
import { loadCurrentInfisicalAuthSettings } from "@/lib/infisical-auth";
import { integrationStateFromRows } from "@/lib/integration-state";
import { getIntegrationStates } from "@/lib/integrations/integration-states";
import { getPersonalAccounts } from "@/lib/integrations/personal-accounts";
import { getWorkspaceSettingsAction } from "@/lib/workspace-actions";

export async function AppShell({ children }: { children: ReactNode }) {
  const { authUser, user, workspace, role, workspaces } = await currentUser();
  const featureFlags = featureFlagsFromUser({
    ...user,
  });
  const emptyIntegrations = integrationStateFromRows([]);
  const [
    recentChats,
    integrationStates,
    codex,
    claudeCode,
    infisical,
    workspaceSettings,
    personalAccounts,
  ] = await Promise.all([
    loadOptionalAppShellData("recent_chats", listCurrentUserRecentChats, []),
    loadOptionalAppShellData("integration_states", getIntegrationStates, null),
    loadOptionalAppShellData("codex_auth", loadCurrentCodexAuthSettings, {
      status: null,
      statusReason: null,
      lastValidatedAt: null,
      lastRotatedAt: null,
      workspaceEngine: null,
    }),
    loadOptionalAppShellData("claude_code_auth", loadCurrentClaudeCodeAuthSettings, {
      status: null,
      statusReason: null,
      lastValidatedAt: null,
      lastRotatedAt: null,
    }),
    loadOptionalAppShellData("infisical_auth", loadCurrentInfisicalAuthSettings, {
      status: null,
      statusReason: null,
      accountEmail: null,
      host: null,
      lastValidatedAt: null,
    }),
    getWorkspaceSettingsAction(),
    loadOptionalAppShellData(
      "personal_accounts",
      getPersonalAccounts,
      emptyIntegrations.personalAccounts,
    ),
  ]);

  const initialData: AppInitialData = {
    user: {
      workosUserId: user.workosUserId,
      email: user.email,
      firstName: authUser.firstName,
      lastName: authUser.lastName,
      avatarUrl: user.avatarUrl,
    },
    workspace: {
      id: workspace.id,
      name: workspace.name,
      role,
    },
    plan: workspaceSettings.plan,
    workspaces: workspaces.map((entry) => ({
      id: entry.workspace.id,
      name: entry.workspace.name,
      role: entry.role,
    })),
    workspaceMembers: workspaceSettings.members.map((member) => ({
      workosUserId: member.userWorkosId,
      email: member.email,
      firstName: member.firstName,
      lastName: member.lastName,
      avatarUrl: member.avatarUrl,
    })),
    // Task metadata hydrates from the API-owned Electric read model. Keeping the server snapshot
    // empty prevents the Next.js composition root from regaining a direct Task database reader.
    tasks: [],
    recentChats,
    integrations: {
      ...emptyIntegrations,
      gmail: integrationStates?.gmail ?? emptyIntegrations.gmail,
      google_calendar: integrationStates?.google_calendar ?? emptyIntegrations.google_calendar,
      google_drive: integrationStates?.google_drive ?? emptyIntegrations.google_drive,
      linear: integrationStates?.linear ?? emptyIntegrations.linear,
      hubspot: integrationStates?.hubspot ?? emptyIntegrations.hubspot,
      posthog: integrationStates?.posthog ?? emptyIntegrations.posthog,
      jamie: integrationStates?.jamie ?? emptyIntegrations.jamie,
      jamie_events: integrationStates?.jamie_events ?? emptyIntegrations.jamie_events,
      convex: integrationStates?.convex ?? emptyIntegrations.convex,
      convex_events: integrationStates?.convex_events ?? emptyIntegrations.convex_events,
      slack: integrationStates?.slack ?? emptyIntegrations.slack,
      granola: integrationStates?.granola ?? emptyIntegrations.granola,
      granola_mcp: integrationStates?.granola_mcp ?? emptyIntegrations.granola_mcp,
      fathom: integrationStates?.fathom ?? emptyIntegrations.fathom,
      attio: integrationStates?.attio ?? emptyIntegrations.attio,
      x_account: integrationStates?.x_account ?? emptyIntegrations.x_account,
      personalAccounts,
      codex: {
        provider: "codex",
        connected: codex.status === "connected",
        status: codex.status ?? "not_connected",
        statusReason: codex.statusReason,
        lastValidatedAt: codex.lastValidatedAt,
        workspaceEngine: codex.workspaceEngine,
      },
      claude_code: {
        provider: "claude_code",
        connected: claudeCode.status === "connected",
        status: claudeCode.status ?? "not_connected",
        statusReason: claudeCode.statusReason,
        lastValidatedAt: claudeCode.lastValidatedAt,
      },
      infisical: {
        provider: "infisical",
        connected: infisical.status === "connected",
        status: infisical.status ?? "not_connected",
        statusReason: infisical.statusReason,
        accountEmail: infisical.accountEmail,
        host: infisical.host,
        lastValidatedAt: infisical.lastValidatedAt,
      },
    },
    featureFlags,
    codexConnected: codex.status === "connected",
    claudeCodeConnected: claudeCode.status === "connected",
    sharedModelAccessEnabled: codex.workspaceEngine?.enabled === true,
    mcpSetup: {
      preferredClient: user.preferredMcpClient,
      completedAt: user.mcpSetupCompletedAt?.toISOString() ?? null,
    },
  };

  return (
    <ProductAnalyticsProvider
      identity={{
        userId: user.workosUserId,
        workspaceId: workspace.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
      }}
    >
      <AppDataProvider initialData={initialData}>
        <BotsProvider key={workspace.id}>{children}</BotsProvider>
      </AppDataProvider>
    </ProductAnalyticsProvider>
  );
}
