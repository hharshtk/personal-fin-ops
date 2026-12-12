import { createRecord, resolve } from "@/server/records";

/**
 * `<collection>.create` for every record collection: accounts, cards, loans,
 * holdings, assets, policies, goals, commitments, categories and
 * transactions. The body is the record, with the id the client made
 * (Article 6). See `@myfinancespace/core/records` for each record's fields.
 */
export async function POST(request: Request, { params }: { params: Promise<{ collection: string }> }) {
  const target = resolve((await params).collection);
  if (target instanceof Response) return target;
  return createRecord(request, target.collection);
}
