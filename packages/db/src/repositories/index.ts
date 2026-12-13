/**
 * Every database operation, scoped to one user. Command names match the API
 * they will sit behind (Article 3): `transactions.create`, `equityPlans.save`.
 *
 * Commands store what they are given. The services behind `/api/v1` run the
 * core's validation first, as the clients do (Article 3); the database's own
 * constraints are the last line of defence, not the validation.
 */
import type { Database } from "../client";
import { equityRepository } from "./equity";
import { goalRepository } from "./goals";
import { importRepository } from "./imports";
import { ledgerQueries } from "./ledger";
import {
  cardRewardsMapping,
  cashAccountMapping,
  categoryMapping,
  commitmentMapping,
  creditCardMapping,
  holdingMapping,
  loanMapping,
  netWorthSnapshotMapping,
  occurrenceMapping,
  physicalAssetMapping,
  policyMapping,
  sipMapping,
  statementMapping,
  transactionMapping,
} from "./mappings";
import { recordRepository } from "./records";
import { workspaceReset } from "./reset";
import { billSchedule } from "./schedule";
import { userRepository } from "./users";
import { workspaceQuery } from "./workspace";

/** The record repositories, without the reads that combine them. */
function repositorySet(db: Database) {
  const ledger = ledgerQueries(db);
  const equity = equityRepository(db);
  return {
    users: userRepository(db),
    categories: recordRepository(db, categoryMapping),
    cashAccounts: { ...recordRepository(db, cashAccountMapping), listWithBalances: ledger.cashAccounts },
    cards: {
      ...recordRepository(db, creditCardMapping),
      balances: ledger.cardBalances,
      openingOutstanding: ledger.cardOpeningOutstanding,
    },
    loans: recordRepository(db, loanMapping),
    holdings: recordRepository(db, holdingMapping),
    sips: recordRepository(db, sipMapping),
    assets: recordRepository(db, physicalAssetMapping),
    policies: recordRepository(db, policyMapping),
    goals: goalRepository(db),
    commitments: recordRepository(db, commitmentMapping),
    statements: recordRepository(db, statementMapping),
    occurrences: { ...recordRepository(db, occurrenceMapping), listWithStatus: ledger.occurrences, ...billSchedule(db) },
    transactions: { ...recordRepository(db, transactionMapping), page: ledger.transactionPage },
    netWorthSnapshots: recordRepository(db, netWorthSnapshotMapping),
    cardRewards: recordRepository(db, cardRewardsMapping),
    equityPlans: equity.plans,
    equityMarketInputs: equity.marketInputs,
    imports: importRepository(db),
  };
}

export type RepositorySet = ReturnType<typeof repositorySet>;

export function createRepositories(db: Database) {
  const repositories = repositorySet(db);
  return { ...repositories, workspace: { ...workspaceQuery(repositories), ...workspaceReset(db) } };
}

export type Repositories = ReturnType<typeof createRepositories>;

/** Runs `work` in one database transaction: everything it writes commits together or not at all. */
export function inTransaction<T>(db: Database, work: (repositories: Repositories) => Promise<T>): Promise<T> {
  return db.transaction((tx) => work(createRepositories(tx)));
}
