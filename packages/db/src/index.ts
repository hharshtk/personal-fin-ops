/**
 * `@myfinancespace/db`: Postgres storage for the API. Server-only. The core,
 * the web client and the mobile app never import it; they reach it through
 * `/api/v1` (Article 4).
 */
export { connect, type Connection, type Database } from "./client";
export { DEMO_EMAIL } from "./demo";
export { StorageError, type StorageErrorCode } from "./errors";
export { newId } from "./ids";
export { createRepositories, inTransaction, type Repositories } from "./repositories";
export type { Page, TransactionPageQuery } from "./repositories/ledger";
export type {
  CardRewards,
  CardRewardsRecord,
  CashAccountRecord,
  CreditCardRecord,
  HoldingRecord,
  NetWorthSnapshotRecord,
  OccurrenceRecord,
  StatementRecord,
} from "./repositories/mappings";
export type { ImportRepository, StoredImport } from "./repositories/imports";
export type { RecordRepository } from "./repositories/records";
export type { NewUser, UserProfile } from "./repositories/users";
export type { Workspace } from "./repositories/workspace";
export type { ImportCreated } from "./schema";
