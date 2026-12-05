// Dependency-free so release scripts can read the same switches the runtime enforces.
export function isManagedCapabilitiesKilled() {
  return process.env.OPENCOMPANY_MANAGED_CAPABILITIES_KILL_SWITCH === "true";
}

export function isManagedCapabilityActionKilled(actionId: string) {
  return new Set(
    (process.env.OPENCOMPANY_DISABLED_MANAGED_CAPABILITY_ACTIONS ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  ).has(actionId);
}
