// Billing v6 bills usage at provider retail / real COGS. Margin comes from
// unused seat-included usage, not a markup on tokens, capabilities, or sandbox
// time.
export const PLATFORM_FEE_BPS = 0;

export type UsageCostResult = {
  billable: boolean;
  providerCostUsdMicros: number;
  platformFeeUsdMicros: number;
  totalCostUsdMicros: number;
  costBasis: Record<string, unknown>;
};

export function calculatePlatformFeeUsdMicros(providerCostUsdMicros: number) {
  if (!Number.isFinite(providerCostUsdMicros) || providerCostUsdMicros <= 0) return 0;
  return Math.round((providerCostUsdMicros * PLATFORM_FEE_BPS) / 10_000);
}
