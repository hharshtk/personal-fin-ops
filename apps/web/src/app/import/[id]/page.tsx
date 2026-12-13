import type { Metadata } from "next";
import { Suspense } from "react";
import { ImportSession } from "@/components/import/ImportSession";
import { DetailSkeleton } from "@/components/ui/DetailSkeleton";

// Workspace screens render in the browser from the signed-in user's records, which
// WorkspaceDataProvider loads once (useWorkspace). The server can't render them, so
// instant-navigation validation would only report the page as dropped.
export const instant = false;

// Ids are the user's own imports, read in the browser, so every id renders on demand.
export const metadata: Metadata = { title: "Import" };

async function Session({ params }: { params: PageProps<"/import/[id]">["params"] }) {
  const { id } = await params;
  return <ImportSession id={id} />;
}

export default function Page({ params }: PageProps<"/import/[id]">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <Session params={params} />
    </Suspense>
  );
}
