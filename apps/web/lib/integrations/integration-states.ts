import type { IntegrationStatesDto } from "@opencompany/protocol";
import type { AttioProviderState, IntegrationState } from "@/lib/integration-state";
import { serverApiClient, serverApiError } from "@/lib/server-api-client";

// Concrete web-side types: the generated z.infer types collapse to `any` under this app's
// tsconfig. A provider the API could not load is null.
export type IntegrationStates = {
  [Key in keyof IntegrationStatesDto & keyof IntegrationState]: IntegrationState[Key] | null;
};

// Server-side snapshot for the app shell's first render.
export async function getIntegrationStates(): Promise<IntegrationStates> {
  const response = await (await serverApiClient()).v1["integration-states"].$get();
  if (!response.ok) throw await serverApiError(response, "Could not load integration states.");
  return (await response.json()).data as IntegrationStates;
}

export async function getAttioIngestionState(): Promise<AttioProviderState> {
  const response = await (await serverApiClient()).v1["integration-accounts"].attio.$get();
  if (!response.ok) throw await serverApiError(response, "Could not load the Attio connection.");
  return (await response.json()).data.state as AttioProviderState;
}
