import type { Metadata } from "next";
import { Suspense } from "react";
import { AccountDetail } from "@/components/views/Accounts";
import { DetailSkeleton } from "@/components/ui/DetailSkeleton";

// Workspace screens render in the browser from the signed-in user's records, which
// WorkspaceDataProvider loads once (useWorkspace). The server can't render them, so
// instant-navigation validation would only report the page as dropped.
export const instant = false;

// Ids are the user's own records, read in the browser, so every id renders on demand.
export const metadata: Metadata = { title: "Account" };

async function Detail({ params }: { params: PageProps<"/accounts/[id]">["params"] }) {
  const { id } = await params;
  return <AccountDetail id={id} />;
}

export default function Page({ params }: PageProps<"/accounts/[id]">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <Detail params={params} />
    </Suspense>
  );
}
