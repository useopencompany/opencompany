export function browserProfilesEnabled() {
  return process.env.OPENCOMPANY_BROWSER_PROFILES_ENABLED === "true";
}

export function browserProfilesKilled() {
  return process.env.OPENCOMPANY_BROWSER_PROFILES_KILL_SWITCH === "true";
}

export function browserProfilesAvailable() {
  return browserProfilesEnabled() && !browserProfilesKilled();
}
