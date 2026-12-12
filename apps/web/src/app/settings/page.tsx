import type { Metadata } from "next";
import { SettingsView } from "@/components/views/Settings";

// Workspace screens render in the browser from the signed-in user's records, which
// WorkspaceDataProvider loads once (useWorkspace). The server can't render them, so
// instant-navigation validation would only report the page as dropped.
export const instant = false;

export const metadata: Metadata = { title: "Settings" };

export default function Page() {
  return <SettingsView />;
}
