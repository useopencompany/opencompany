import { browserProfilesAvailable } from "@opencompany/agent/browser-profiles/availability";
import { SettingsRoute } from "@/components/Routes";

export default function SettingsPage() {
  return <SettingsRoute browserProfilesEnabled={browserProfilesAvailable()} />;
}
