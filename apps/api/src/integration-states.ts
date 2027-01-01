import type { IntegrationState } from "@opencompany/agent/integration-state";
import { getAttioMcpIntegrationState } from "@opencompany/agent/integrations/attio-mcp";
import { getConvexEventsIntegrationState } from "@opencompany/agent/integrations/convex-log-stream";
import { getConvexIntegrationState } from "@opencompany/agent/integrations/convex-mcp";
import { getFathomIntegrationState } from "@opencompany/agent/integrations/fathom";
import { getGoogleIntegrationState } from "@opencompany/agent/integrations/google-data";
import { getGranolaIntegrationState } from "@opencompany/agent/integrations/granola";
import { getGranolaMcpIntegrationState } from "@opencompany/agent/integrations/granola-mcp";
import { getHubSpotMcpIntegrationState } from "@opencompany/agent/integrations/hubspot-mcp";
import { getJamieEventsIntegrationState } from "@opencompany/agent/integrations/jamie-events";
import { getJamieMcpIntegrationState } from "@opencompany/agent/integrations/jamie-mcp";
import { getLinearIntegrationState } from "@opencompany/agent/integrations/linear-mcp";
import { getPostHogIntegrationState } from "@opencompany/agent/integrations/posthog-mcp";
import { getSlackIntegrationState } from "@opencompany/agent/integrations/slack";
import { getXAccountIntegrationState } from "@opencompany/agent/integrations/x-account";
import { captureException } from "@opencompany/observability";
import type { IntegrationStatesDto } from "@opencompany/protocol";

type DbLike = any;

export async function loadIntegrationStates(
  userId: string,
  db: DbLike,
): Promise<IntegrationStatesDto> {
  const [
    google,
    linear,
    hubspot,
    posthog,
    jamie,
    jamieEvents,
    convex,
    convexEvents,
    slack,
    granola,
    granolaMcp,
    fathom,
    attio,
    xAccount,
  ] = await Promise.all([
    settle("google", getGoogleIntegrationState(userId, db)),
    settle("linear", getLinearIntegrationState(userId, db)),
    settle("hubspot", getHubSpotMcpIntegrationState(userId, db)),
    settle("posthog", getPostHogIntegrationState(userId, db)),
    settle("jamie", getJamieMcpIntegrationState(userId, db)),
    settle("jamie_events", getJamieEventsIntegrationState(userId, db)),
    settle("convex", getConvexIntegrationState(userId, db)),
    settle("convex_events", getConvexEventsIntegrationState(userId, db)),
    settle("slack", getSlackIntegrationState(userId, db)),
    settle("granola", getGranolaIntegrationState(userId, db)),
    settle("granola_mcp", getGranolaMcpIntegrationState(userId, db)),
    settle("fathom", getFathomIntegrationState(userId, db)),
    settle("attio", getAttioMcpIntegrationState(userId, db)),
    settle("x_account", getXAccountIntegrationState(userId, db)),
  ]);
  return {
    gmail: stateDto(google?.gmail),
    google_calendar: stateDto(google?.google_calendar),
    google_drive: stateDto(google?.google_drive),
    linear: stateDto(linear),
    hubspot: stateDto(hubspot),
    posthog: stateDto(posthog),
    jamie: stateDto(jamie),
    jamie_events: stateDto(jamieEvents),
    convex: stateDto(convex),
    convex_events: stateDto(convexEvents),
    slack: stateDto(slack),
    granola: stateDto(granola),
    granola_mcp: stateDto(granolaMcp),
    fathom: stateDto(fathom),
    attio: stateDto(attio),
    x_account: stateDto(xAccount),
  };
}

// Each provider degrades on its own: a failed load is reported and returned as null.
async function settle<T>(source: string, load: Promise<T>): Promise<T | null> {
  try {
    return await load;
  } catch (error) {
    captureException(error, { event: "opencompany.api_integration_state_load_failed", source });
    return null;
  }
}

type ProviderStatus = IntegrationState["linear"]["status"];

// The loaders filter disconnected rows out, so the contract omits that status.
function stateDto<T extends { status: ProviderStatus }>(state: T | null | undefined) {
  if (!state) return null;
  const status: Exclude<ProviderStatus, "disconnected"> =
    state.status === "disconnected" ? "not_connected" : state.status;
  return { ...state, status };
}
