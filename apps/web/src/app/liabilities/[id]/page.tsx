import type { Metadata } from "next";
import { Suspense } from "react";
import { LoanDetail } from "@/components/views/Liabilities";
import { DetailSkeleton } from "@/components/ui/DetailSkeleton";

// Workspace screens render in the browser from the signed-in user's records, which
// WorkspaceDataProvider loads once (useWorkspace). The server can't render them, so
// instant-navigation validation would only report the page as dropped.
export const instant = false;

// Ids are the user's own records, read in the browser, so every id renders on demand.
export const metadata: Metadata = { title: "Loan" };

async function Detail({ params }: { params: PageProps<"/liabilities/[id]">["params"] }) {
  const { id } = await params;
  return <LoanDetail id={id} />;
}

export default function Page({ params }: PageProps<"/liabilities/[id]">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <Detail params={params} />
    </Suspense>
  );
}
