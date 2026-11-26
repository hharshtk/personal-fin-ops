/**
 * How each domain record maps to its row and back. A record type here is the
 * domain type as it is stored: where the domain type carries a derived figure
 * (a cash account's `balance`, a holding's `sipId`), the record type carries
 * what it is derived from instead.
 */
import { asc, desc, eq, ne } from "drizzle-orm";
import type { CARD_REWARDS } from "@myfinancespace/core/data/card-rewards";
import type { Statement } from "@myfinancespace/core/data/ledger";
import type {
  CashAccount,
  CashAccountKind,
  Category,
  Commitment,
  CreditCard,
  CurrencyCode,
  Holding,
  ISODate,
  Loan,
  NetWorthSnapshot,
  PhysicalAsset,
  Policy,
  Sip,
  Transaction,
} from "@myfinancespace/core/types";
import {
  LEDGER_CURRENCY,
  compact,
  decimal,
  linkFromRow,
  linkToRow,
  major,
  minor,
  nul,
  num,
  opt,
  optDecimal,
  optMajor,
  optMinor,
  optNum,
} from "../mapping";
import {
  billOccurrences,
  cardRewards,
  cardStatements,
  categories,
  commitments,
  holdings,
  insurancePolicies,
  ledgerAccounts,
  loans,
  netWorthSnapshots,
  physicalAssets,
  sips,
  transactions,
} from "../schema";
import { byPosition, type RecordMapping } from "./records";

/* ───────────── Record types ───────────── */

/** A bank, cash or deposit account as stored: its opening balance, not the computed `balance`. */
export type CashAccountRecord = Omit<CashAccount, "balance"> & { openingBalance: number; openingBalanceOn: ISODate };
/** A credit card with its opening balance, negative while money is owed. */
export type CreditCardRecord = CreditCard & { openingBalance: number; openingBalanceOn: ISODate };
/** A holding with the date of its valuation. `sipId` comes from the SIP that points at it. */
export type HoldingRecord = Omit<Holding, "sipId"> & { valuedOn: ISODate };
export type StatementRecord = Statement & { id: string };
export interface OccurrenceRecord {
  id: string;
  commitmentId: string;
  date: ISODate;
  /** Expected amount. */
  amount: number;
  /** For a card bill, the statement it settles. */
  statementId?: string;
}
export type NetWorthSnapshotRecord = NetWorthSnapshot & { id: string };
export type CardRewards = NonNullable<(typeof CARD_REWARDS)[string]>;
export type CardRewardsRecord = CardRewards & { id: string; cardId: string };

/* ───────────── Categories ───────────── */

export const categoryMapping: RecordMapping<typeof categories, Category> = {
  noun: "category",
  table: categories,
  orderBy: byPosition,
  toRow: (c, userId) => ({ id: c.id, userId, name: c.name, group: c.group, monthlyBudgetMinor: optMinor(c.budget) }),
  fromRow: (r) => compact({ id: r.id, name: r.name, group: r.group, budget: optMajor(r.monthlyBudgetMinor) }),
};

/* ───────────── Ledger accounts ───────────── */

type LedgerAccountRow = typeof ledgerAccounts.$inferSelect;

const NO_CASH_FIELDS = {
  openedOn: null,
  role: null,
  liquid: null,
  goalId: null,
  interestRate: null,
  principalMinor: null,
  maturityOn: null,
  maturityAmountMinor: null,
  installmentMinor: null,
  installmentsPaid: null,
  installmentsTotal: null,
} as const;

const NO_CARD_FIELDS = {
  network: null,
  creditLimitMinor: null,
  statementDay: null,
  dueDay: null,
  rewardPoints: null,
  autopayFromAccountId: null,
} as const;

export function cashAccountFromRow(r: LedgerAccountRow): CashAccountRecord {
  return compact({
    id: r.id,
    kind: r.kind as CashAccountKind,
    name: r.name,
    institution: r.institution,
    mask: opt(r.mask),
    currency: r.currency as CurrencyCode,
    openingBalance: major(r.openingBalanceMinor),
    openingBalanceOn: r.openingBalanceOn,
    role: r.role ?? "",
    interestRate: optNum(r.interestRate),
    openedOn: r.openedOn ?? r.openingBalanceOn,
    principal: optMajor(r.principalMinor),
    maturityDate: opt(r.maturityOn),
    maturityAmount: optMajor(r.maturityAmountMinor),
    installment: optMajor(r.installmentMinor),
    installmentsPaid: opt(r.installmentsPaid),
    installmentsTotal: opt(r.installmentsTotal),
    liquid: r.liquid ?? false,
    goalId: opt(r.goalId),
  });
}

export const cashAccountMapping: RecordMapping<typeof ledgerAccounts, CashAccountRecord> = {
  noun: "account",
  table: ledgerAccounts,
  orderBy: byPosition,
  scope: (t) => ne(t.kind, "credit_card"),
  toRow: (a, userId) => ({
    id: a.id,
    userId,
    kind: a.kind,
    name: a.name,
    institution: a.institution,
    mask: nul(a.mask),
    currency: a.currency,
    openingBalanceMinor: minor(a.openingBalance),
    openingBalanceOn: a.openingBalanceOn,
    ...NO_CARD_FIELDS,
    openedOn: a.openedOn,
    role: a.role,
    liquid: a.liquid,
    goalId: nul(a.goalId),
    interestRate: optDecimal(a.interestRate),
    principalMinor: optMinor(a.principal),
    maturityOn: nul(a.maturityDate),
    maturityAmountMinor: optMinor(a.maturityAmount),
    installmentMinor: optMinor(a.installment),
    installmentsPaid: nul(a.installmentsPaid),
    installmentsTotal: nul(a.installmentsTotal),
  }),
  fromRow: cashAccountFromRow,
};

export const creditCardMapping: RecordMapping<typeof ledgerAccounts, CreditCardRecord> = {
  noun: "card",
  table: ledgerAccounts,
  orderBy: byPosition,
  scope: (t) => eq(t.kind, "credit_card"),
  toRow: (c, userId) => ({
    id: c.id,
    userId,
    kind: "credit_card",
    name: c.name,
    institution: c.institution,
    mask: c.mask,
    currency: c.currency,
    openingBalanceMinor: minor(c.openingBalance),
    openingBalanceOn: c.openingBalanceOn,
    ...NO_CASH_FIELDS,
    network: c.network,
    creditLimitMinor: minor(c.limit),
    statementDay: c.statementDay,
    dueDay: c.dueDay,
    rewardPoints: c.rewardPoints,
    autopayFromAccountId: nul(c.autopayFrom),
  }),
  fromRow: (r) =>
    compact({
      id: r.id,
      name: r.name,
      institution: r.institution,
      network: r.network!,
      mask: r.mask ?? "",
      currency: r.currency as CurrencyCode,
      limit: major(r.creditLimitMinor ?? 0),
      statementDay: r.statementDay!,
      dueDay: r.dueDay!,
      rewardPoints: r.rewardPoints ?? 0,
      autopayFrom: opt(r.autopayFromAccountId),
      openingBalance: major(r.openingBalanceMinor),
      openingBalanceOn: r.openingBalanceOn,
    }),
};

/* ───────────── Loans, investments, assets, insurance ───────────── */

export const loanMapping: RecordMapping<typeof loans, Loan> = {
  noun: "loan",
  table: loans,
  orderBy: byPosition,
  toRow: (l, userId) => ({
    id: l.id,
    userId,
    kind: l.kind,
    name: l.name,
    lender: l.lender,
    mask: nul(l.mask),
    currency: l.currency,
    principalMinor: minor(l.principal),
    rate: decimal(l.rate),
    rateType: l.rateType,
    tenureMonths: l.tenureMonths,
    emiMinor: minor(l.emi),
    emiDay: l.emiDay,
    firstEmiOn: l.firstEmi,
    debitAccountId: l.debitAccountId,
    assetId: nul(l.assetId),
    note: nul(l.note),
  }),
  fromRow: (r) =>
    compact({
      id: r.id,
      kind: r.kind,
      name: r.name,
      lender: r.lender,
      mask: opt(r.mask),
      currency: r.currency as CurrencyCode,
      principal: major(r.principalMinor),
      rate: num(r.rate),
      rateType: r.rateType,
      tenureMonths: r.tenureMonths,
      emi: major(r.emiMinor),
      emiDay: r.emiDay,
      firstEmi: r.firstEmiOn,
      debitAccountId: r.debitAccountId,
      assetId: opt(r.assetId),
      note: opt(r.note),
    }),
};

export const holdingMapping: RecordMapping<typeof holdings, HoldingRecord> = {
  noun: "holding",
  table: holdings,
  orderBy: byPosition,
  toRow: (h, userId) => ({
    id: h.id,
    userId,
    assetClass: h.assetClass,
    type: h.type,
    name: h.name,
    symbol: nul(h.symbol),
    platform: h.platform,
    currency: LEDGER_CURRENCY,
    units: optDecimal(h.units),
    avgCost: optDecimal(h.avgCost),
    price: optDecimal(h.price),
    investedMinor: minor(h.invested),
    currentValueMinor: minor(h.current),
    valuedOn: h.valuedOn,
    dayChangePct: optDecimal(h.dayChangePct),
    xirr: optDecimal(h.xirr),
    goalId: nul(h.goalId),
    lockIn: nul(h.lockIn),
    note: nul(h.note),
  }),
  fromRow: (r) =>
    compact({
      id: r.id,
      assetClass: r.assetClass,
      type: r.type,
      name: r.name,
      symbol: opt(r.symbol),
      platform: r.platform,
      units: optNum(r.units),
      avgCost: optNum(r.avgCost),
      price: optNum(r.price),
      invested: major(r.investedMinor),
      current: major(r.currentValueMinor),
      valuedOn: r.valuedOn,
      dayChangePct: optNum(r.dayChangePct),
      xirr: optNum(r.xirr),
      goalId: opt(r.goalId),
      lockIn: opt(r.lockIn),
      note: opt(r.note),
    }),
};

export const sipMapping: RecordMapping<typeof sips, Sip> = {
  noun: "SIP",
  table: sips,
  orderBy: (t) => [asc(t.createdAt), asc(t.id)],
  toRow: (s, userId) => ({
    id: s.id,
    userId,
    holdingId: s.holdingId,
    kind: s.kind,
    currency: LEDGER_CURRENCY,
    amountMinor: minor(s.amount),
    day: s.day,
    debitAccountId: s.debitAccountId,
    startedOn: s.startedOn,
  }),
  fromRow: (r) => ({
    id: r.id,
    holdingId: r.holdingId,
    amount: major(r.amountMinor),
    day: r.day,
    debitAccountId: r.debitAccountId,
    startedOn: r.startedOn,
    kind: r.kind,
  }),
};

export const physicalAssetMapping: RecordMapping<typeof physicalAssets, PhysicalAsset> = {
  noun: "asset",
  table: physicalAssets,
  orderBy: byPosition,
  toRow: (a, userId) => ({
    id: a.id,
    userId,
    kind: a.kind,
    name: a.name,
    detail: a.detail,
    currency: LEDGER_CURRENCY,
    acquiredOn: a.acquiredOn,
    costMinor: minor(a.cost),
    currentValueMinor: minor(a.currentValue),
    valuationNote: a.valuationNote,
    loanId: nul(a.loanId),
    policyId: nul(a.policyId),
  }),
  fromRow: (r) =>
    compact({
      id: r.id,
      kind: r.kind,
      name: r.name,
      detail: r.detail,
      acquiredOn: r.acquiredOn,
      cost: major(r.costMinor),
      currentValue: major(r.currentValueMinor),
      valuationNote: r.valuationNote,
      loanId: opt(r.loanId),
      policyId: opt(r.policyId),
    }),
};

export const policyMapping: RecordMapping<typeof insurancePolicies, Policy> = {
  noun: "policy",
  table: insurancePolicies,
  orderBy: byPosition,
  toRow: (p, userId) => ({
    id: p.id,
    userId,
    kind: p.kind,
    name: p.name,
    insurer: p.insurer,
    policyNo: p.policyNo,
    currency: LEDGER_CURRENCY,
    coverMinor: minor(p.cover),
    premiumMinor: minor(p.premium),
    frequency: p.frequency,
    startedOn: p.startedOn,
    renewsOn: p.renewsOn,
    insured: p.insured,
    nominee: nul(p.nominee),
    assetId: nul(p.assetId),
    payFromAccountId: nul(p.payFromId),
    features: p.features,
  }),
  fromRow: (r) =>
    compact({
      id: r.id,
      kind: r.kind,
      name: r.name,
      insurer: r.insurer,
      policyNo: r.policyNo,
      cover: major(r.coverMinor),
      premium: major(r.premiumMinor),
      frequency: r.frequency,
      startedOn: r.startedOn,
      renewsOn: r.renewsOn,
      insured: r.insured,
      nominee: opt(r.nominee),
      assetId: opt(r.assetId),
      payFromId: opt(r.payFromAccountId),
      features: r.features,
    }),
};

/* ───────────── Commitments, statements, bills ───────────── */

export const commitmentMapping: RecordMapping<typeof commitments, Commitment> = {
  noun: "commitment",
  table: commitments,
  orderBy: byPosition,
  toRow: (c, userId) => ({
    id: c.id,
    userId,
    name: c.name,
    kind: c.kind,
    currency: LEDGER_CURRENCY,
    amountMinor: minor(c.amount),
    variable: c.variable,
    cadence: c.cadence,
    day: c.day,
    payFromAccountId: c.payFromId,
    autopay: c.autopay,
    categoryId: c.categoryId,
    ...linkToRow(c.link),
  }),
  fromRow: (r) =>
    compact({
      id: r.id,
      name: r.name,
      kind: r.kind,
      amount: major(r.amountMinor),
      variable: r.variable,
      cadence: r.cadence,
      day: r.day,
      payFromId: r.payFromAccountId,
      autopay: r.autopay,
      categoryId: r.categoryId,
      link: linkFromRow(r),
    }),
};

export const statementMapping: RecordMapping<typeof cardStatements, StatementRecord> = {
  noun: "card statement",
  table: cardStatements,
  orderBy: (t) => [asc(t.statementOn), asc(t.id)],
  toRow: (s, userId) => ({
    id: s.id,
    userId,
    accountId: s.cardId,
    currency: LEDGER_CURRENCY,
    periodStartOn: s.periodStart,
    statementOn: s.date,
    dueOn: s.due,
    amountMinor: minor(s.amount),
    minimumDueMinor: optMinor(s.minimumDue),
  }),
  fromRow: (r) =>
    compact({
      id: r.id,
      cardId: r.accountId,
      periodStart: r.periodStartOn,
      date: r.statementOn,
      due: r.dueOn,
      amount: major(r.amountMinor),
      minimumDue: optMajor(r.minimumDueMinor),
    }),
};

export const occurrenceMapping: RecordMapping<typeof billOccurrences, OccurrenceRecord> = {
  noun: "bill",
  table: billOccurrences,
  orderBy: (t) => [asc(t.dueOn), asc(t.id)],
  toRow: (o, userId) => ({
    id: o.id,
    userId,
    commitmentId: o.commitmentId,
    dueOn: o.date,
    currency: LEDGER_CURRENCY,
    expectedAmountMinor: minor(o.amount),
    statementId: nul(o.statementId),
  }),
  fromRow: (r) =>
    compact({
      id: r.id,
      commitmentId: r.commitmentId,
      date: r.dueOn,
      amount: major(r.expectedAmountMinor),
      statementId: opt(r.statementId),
    }),
};

/* ───────────── Transactions ───────────── */

export const transactionMapping: RecordMapping<typeof transactions, Transaction> = {
  noun: "transaction",
  table: transactions,
  // Newest first, the order every ledger screen shows.
  orderBy: (t) => [desc(t.occurredOn), desc(t.id)],
  toRow: (t, userId) => ({
    id: t.id,
    userId,
    accountId: t.accountId,
    occurredOn: t.date,
    description: t.description,
    currency: LEDGER_CURRENCY,
    amountMinor: minor(t.amount),
    type: t.type,
    categoryId: t.categoryId,
    counterpartyAccountId: nul(t.counterpartyId),
    method: t.method,
    commitmentId: nul(t.commitmentId),
    occurrenceId: nul(t.occurrenceId),
    ...linkToRow(t.link),
    note: nul(t.note),
    source: t.source,
    status: t.status,
  }),
  fromRow: (r) =>
    compact({
      id: r.id,
      date: r.occurredOn,
      description: r.description,
      amount: major(r.amountMinor),
      type: r.type,
      categoryId: r.categoryId,
      accountId: r.accountId,
      counterpartyId: opt(r.counterpartyAccountId),
      method: r.method,
      commitmentId: opt(r.commitmentId),
      occurrenceId: opt(r.occurrenceId),
      link: linkFromRow(r),
      note: opt(r.note),
      source: r.source,
      status: r.status,
    }),
};

/* ───────────── History and rewards ───────────── */

export const netWorthSnapshotMapping: RecordMapping<typeof netWorthSnapshots, NetWorthSnapshotRecord> = {
  noun: "net worth snapshot",
  table: netWorthSnapshots,
  orderBy: (t) => [asc(t.month)],
  toRow: (s, userId) => ({
    id: s.id,
    userId,
    month: s.month,
    currency: LEDGER_CURRENCY,
    cashMinor: minor(s.cash),
    investmentsMinor: minor(s.investments),
    retirementMinor: minor(s.retirement),
    realEstateMinor: minor(s.realEstate),
    vehiclesMinor: minor(s.vehicles),
    goldMinor: minor(s.gold),
    liabilitiesMinor: minor(s.liabilities),
  }),
  fromRow: (r) => ({
    id: r.id,
    month: r.month,
    cash: major(r.cashMinor),
    investments: major(r.investmentsMinor),
    retirement: major(r.retirementMinor),
    realEstate: major(r.realEstateMinor),
    vehicles: major(r.vehiclesMinor),
    gold: major(r.goldMinor),
    liabilities: major(r.liabilitiesMinor),
  }),
};

export const cardRewardsMapping: RecordMapping<typeof cardRewards, CardRewardsRecord> = {
  noun: "card rewards",
  table: cardRewards,
  orderBy: (t) => [asc(t.createdAt), asc(t.id)],
  toRow: (r, userId) => ({
    id: r.id,
    userId,
    accountId: r.cardId,
    issuerUrl: r.issuerUrl,
    benefits: r.benefits,
    details:
      r.kind === "points"
        ? {
            kind: "points",
            earnedLastStatement: r.earnedLastStatement,
            expiry: r.expiry,
            quarter: {
              eligibleSpendMinor: minor(r.quarter.eligibleSpend),
              targetMinor: minor(r.quarter.target),
              voucherMinor: minor(r.quarter.voucher),
              endsOn: r.quarter.endsOn,
            },
          }
        : {
            kind: "cashback",
            lastCredit: { amountMinor: minor(r.lastCredit.amount), date: r.lastCredit.date },
            creditedThisFYMinor: minor(r.creditedThisFY),
          },
  }),
  fromRow: (row) => {
    const base = { id: row.id, cardId: row.accountId, issuerUrl: row.issuerUrl, benefits: row.benefits };
    const d = row.details;
    return d.kind === "points"
      ? {
          ...base,
          kind: "points",
          earnedLastStatement: d.earnedLastStatement,
          expiry: d.expiry,
          quarter: {
            eligibleSpend: major(d.quarter.eligibleSpendMinor),
            target: major(d.quarter.targetMinor),
            voucher: major(d.quarter.voucherMinor),
            endsOn: d.quarter.endsOn,
          },
        }
      : {
          ...base,
          kind: "cashback",
          lastCredit: { amount: major(d.lastCredit.amountMinor), date: d.lastCredit.date },
          creditedThisFY: major(d.creditedThisFYMinor),
        };
  },
};
