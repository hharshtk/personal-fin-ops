import type { Metadata } from "next";
import { Suspense } from "react";
import { InvestmentsView } from "@/components/views/Investments";
import { PageHeader, TableSkeleton } from "@/components/ui/primitives";

// Workspace screens render in the browser from the signed-in user's records, which
// WorkspaceDataProvider loads once (useWorkspace). The server can't render them, so
// instant-navigation validation would only report the page as dropped.
export const instant = false;

export const metadata: Metadata = { title: "Investments" };

export default function Page() {
  return (
    <Suspense
      fallback={
        <div>
          <PageHeader title="Investments" meta="Loading holdings…" />
          <div className="mt-6">
            <TableSkeleton rows={10} cols={7} />
          </div>
        </div>
      }
    >
      <InvestmentsView />
    </Suspense>
  );
}
