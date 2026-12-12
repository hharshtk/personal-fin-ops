import { resolve, restoreRecord } from "@/server/records";

/** `<collection>.restore`: undoes a delete, the Undo after deleting (Article 3). */
export async function POST(request: Request, { params }: { params: Promise<{ collection: string; id: string }> }) {
  const { collection, id } = await params;
  const t = resolve(collection, id);
  return t instanceof Response ? t : restoreRecord(request, t.collection, t.id!);
}
