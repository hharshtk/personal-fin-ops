import { deleteRecord, getRecord, resolve, updateRecord } from "@/server/records";

type Params = { params: Promise<{ collection: string; id: string }> };

async function target({ params }: Params) {
  const { collection, id } = await params;
  return resolve(collection, id);
}

/** `<collection>.get`: one record. */
export async function GET(request: Request, context: Params) {
  const t = await target(context);
  return t instanceof Response ? t : getRecord(request, t.collection, t.id!);
}

/** `<collection>.update`: a JSON merge patch of the fields to change, `null` to clear one. */
export async function PATCH(request: Request, context: Params) {
  const t = await target(context);
  return t instanceof Response ? t : updateRecord(request, t.collection, t.id!);
}

/** `<collection>.delete`: soft-deletes the record, unless other records still use it (409 `in_use`). */
export async function DELETE(request: Request, context: Params) {
  const t = await target(context);
  return t instanceof Response ? t : deleteRecord(request, t.collection, t.id!);
}
