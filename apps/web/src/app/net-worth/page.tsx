import type { Metadata } from "next";
import { NetWorthView } from "@/components/views/NetWorth";

// Workspace screens render in the browser from the signed-in user's records, which
// WorkspaceDataProvider loads once (useWorkspace). The server can't render them, so
// instant-navigation validation would only report the page as dropped.
export const instant = false;

export const metadata: Metadata = { title: "Net worth" };

export default function Page() {
  return <NetWorthView />;
}
