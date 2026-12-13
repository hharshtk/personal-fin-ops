import { restoreImport } from "@/server/imports";

/** imports.restore: brings back an import that `DELETE /api/v1/imports/<id>` undid. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return restoreImport(request, (await params).id);
}
