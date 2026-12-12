/**
 * Bill rules that need no records. The rules that do (status, what is still
 * owed, planning a payment) are methods of a workspace: see `createWorkspace`
 * in ./workspace, or the demo's in ./data.
 */
export { billSummary, needsPayment, type Bill, type BillTotal, type OccurrencePayment } from "./workspace";
export type { NewTransaction } from "./transactions";
