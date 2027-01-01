import {
  calculatePlatformFeeUsdMicros,
  PLATFORM_FEE_BPS,
  type UsageCostResult,
} from "./platform-fee";

// --- E2B sandbox compute pricing ---------------------------------------------
// E2B bills sandbox compute per second of *running* (non-paused) time, scaled by the
// sandbox's allocated vCPU and RAM. Rates are expressed in USD micros per second.
// Verified 2026-09-10 against https://e2b.dev/pricing. Bump SANDBOX_PRICING_VERSION
// when these rates change.
export const SANDBOX_VCPU_USD_MICROS_PER_SECOND = 14; // $0.000014 per vCPU-second
export const SANDBOX_RAM_GIB_USD_MICROS_PER_SECOND = 4.5; // $0.0000045 per GiB-second
const SANDBOX_PRICING_VERSION = "e2b.2026-06.standard";
const MIB_PER_GIB = 1024;

export type SandboxResourceConfig = {
  vcpu: number;
  ramMiB: number;
};

// Legacy default allocation. Runtime billing uses the actual CPU/RAM reported by E2B
// in sandbox-billing.ts rather than assuming a template allocation.
export const DEFAULT_SANDBOX_RESOURCES: SandboxResourceConfig = { vcpu: 2, ramMiB: 512 };

export type SandboxUsageCostInput = {
  template?: string | null;
  vcpu: number;
  ramMiB: number;
  activeMs: number;
};

export function calculateSandboxUsageCost(input: SandboxUsageCostInput): UsageCostResult {
  const activeMs =
    Number.isFinite(input.activeMs) && input.activeMs > 0 ? Math.floor(input.activeMs) : 0;
  const activeSeconds = activeMs / 1000;
  const vcpu = Number.isFinite(input.vcpu) && input.vcpu > 0 ? input.vcpu : 0;
  const ramGiB = Number.isFinite(input.ramMiB) && input.ramMiB > 0 ? input.ramMiB / MIB_PER_GIB : 0;

  const vcpuCostUsdMicros = Math.round(activeSeconds * vcpu * SANDBOX_VCPU_USD_MICROS_PER_SECOND);
  const ramCostUsdMicros = Math.round(
    activeSeconds * ramGiB * SANDBOX_RAM_GIB_USD_MICROS_PER_SECOND,
  );
  const providerCostUsdMicros = vcpuCostUsdMicros + ramCostUsdMicros;
  const platformFeeUsdMicros = calculatePlatformFeeUsdMicros(providerCostUsdMicros);
  const totalCostUsdMicros = providerCostUsdMicros + platformFeeUsdMicros;

  return {
    billable: totalCostUsdMicros > 0,
    providerCostUsdMicros,
    platformFeeUsdMicros,
    totalCostUsdMicros,
    costBasis: {
      kind: "sandbox_usage",
      template: input.template ?? null,
      pricingVersion: SANDBOX_PRICING_VERSION,
      platformFeeBps: PLATFORM_FEE_BPS,
      vcpu,
      ramMiB: Number.isFinite(input.ramMiB) && input.ramMiB > 0 ? Math.floor(input.ramMiB) : 0,
      activeMs,
      ratesUsdMicrosPerSecond: {
        vcpu: SANDBOX_VCPU_USD_MICROS_PER_SECOND,
        ramGiB: SANDBOX_RAM_GIB_USD_MICROS_PER_SECOND,
      },
      costsUsdMicros: {
        vcpu: vcpuCostUsdMicros,
        ram: ramCostUsdMicros,
      },
    },
  };
}
