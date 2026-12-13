import { addMonths, formatMoney } from "@myfinancespace/core/format";
import { standardEmi } from "@myfinancespace/core/loans";
import {
  ASSET_KINDS,
  BILL_KINDS,
  CADENCES,
  CARD_NETWORKS,
  CASH_ACCOUNT_KINDS,
  CATEGORY_GROUPS,
  GOAL_KINDS,
  GOAL_STATUSES,
  HOLDING_CLASSES,
  LOAN_KINDS,
  POLICY_FREQUENCIES,
  POLICY_KINDS,
  RATE_TYPES,
  isDepositKind,
  categoryNameTaken,
  isSpendingGroup,
  suggestedCategory,
  type Collection,
  type Option,
} from "@myfinancespace/core/records";
import type { CashAccountKind, CategoryGroup, CommitmentKind, EntityRef, ISODate } from "@myfinancespace/core/types";
import type { Workspace } from "@myfinancespace/core/workspace";
import { addRecord } from "@/components/workspace/state";
import { draftBool, draftText, negated, text, type AllocationDraft, type Draft, type FieldSpec, type FormSpec } from "./RecordForm";

/* ───────────── Choices built from the user's records ───────────── */

/** Bank and cash accounts that money moves through (not deposits). */
const spendingAccounts = (ws: Workspace): Option[] =>
  ws.cashAccounts.filter((a) => !isDepositKind(a.kind)).map((a) => ({ value: a.id, label: ws.ledgerAccountName(a.id) }));
/** Accounts and cards that can pay a bill. */
const payers = (ws: Workspace): Option[] => ws.ledgerAccountIds.map((id) => ({ value: id, label: ws.ledgerAccountName(id) }));
const loans = (ws: Workspace): Option[] => ws.loans.map((l) => ({ value: l.id, label: `${l.name} · ${l.lender}` }));
const assets = (ws: Workspace): Option[] => ws.assets.map((a) => ({ value: a.id, label: a.name }));
const policies = (ws: Workspace): Option[] => ws.policies.map((p) => ({ value: p.id, label: `${p.insurer} ${p.name}` }));
const categories = (ws: Workspace, groups?: CategoryGroup[]): Option[] =>
  [...ws.categories]
    .sort((a, b) => Number(groups?.includes(b.group) ?? 0) - Number(groups?.includes(a.group) ?? 0))
    .map((c) => ({ value: c.id, label: `${c.name} · ${CATEGORY_GROUPS.find((g) => g.value === c.group)?.label.split(" (")[0] ?? c.group}` }));

/** What a bill can be for, as `kind:id`. */
function linkChoices(ws: Workspace): Option[] {
  return [
    ...ws.loans.map((l) => ({ value: `loan:${l.id}`, label: `Loan · ${l.name}` })),
    ...ws.policies.map((p) => ({ value: `policy:${p.id}`, label: `Policy · ${p.insurer} ${p.name}` })),
    ...ws.holdings.map((h) => ({ value: `holding:${h.id}`, label: `Investment · ${h.name}` })),
    ...ws.cashAccounts.filter((a) => isDepositKind(a.kind)).map((a) => ({ value: `account:${a.id}`, label: `Deposit · ${a.name}` })),
    ...ws.assets.map((a) => ({ value: `asset:${a.id}`, label: `Asset · ${a.name}` })),
    ...ws.goals.map((g) => ({ value: `goal:${g.id}`, label: `Goal · ${g.name}` })),
  ];
}
const linkText = (link?: EntityRef) => (link ? `${link.kind}:${link.id}` : "");
function linkFrom(value: string): EntityRef | undefined {
  const [kind, id] = value.split(":");
  return kind && id ? ({ kind, id } as EntityRef) : undefined;
}

const noAccount = (what: string) => ({
  message: `${what} needs an account to come from. Add your bank account or cash first.`,
  action: { label: "Add an account", target: addRecord("accounts") },
});

const preset = (p: Record<string, unknown> | undefined, key: string) => text(p?.[key]);
const typed = (draft: Draft, key: string) => draftText(draft, key).trim();

/** The next date on or after `today` that falls on `day` of the month. */
function nextOnDay(today: ISODate, day: number): ISODate {
  const thisMonth = addMonths(today, 0, day);
  return thisMonth >= today ? thisMonth : addMonths(today, 1, day);
}

/* ───────────── Categories ───────────── */

const category: FormSpec<"categories"> = {
  collection: "categories",
  intro: "Categories sort your transactions. Spending categories can carry a monthly budget.",
  blank: (_ws, p) => ({ name: preset(p, "name"), group: preset(p, "group") || "essentials", budget: "" }),
  fromRecord: (c) => ({ name: c.name, group: c.group, budget: text(c.budget) }),
  fields: (draft) => {
    const spending = isSpendingGroup(draftText(draft, "group") as CategoryGroup);
    return [
      { key: "name", label: "Name", type: "text", placeholder: "e.g. Groceries", maxLength: 60 },
      { key: "group", label: "Group", type: "select", options: CATEGORY_GROUPS, half: spending },
      ...(spending ? [{ key: "budget", label: "Monthly budget (₹)", type: "money", optional: true, half: true } satisfies FieldSpec] : []),
    ];
  },
  toInput: (draft) => ({ name: typed(draft, "name"), group: draft.group, budget: typed(draft, "budget") }),
  check: (c, ws) => (categoryNameTaken(ws.categories, c) ? { name: "You already have a category with that name." } : {}),
};

/* ───────────── Accounts and deposits ───────────── */

const account: FormSpec<"accounts"> = {
  collection: "accounts",
  intro: "A bank account, cash, or a fixed or recurring deposit. Its balance moves with the transactions you add.",
  blank: (ws, p) => ({
    kind: preset(p, "kind") || "savings",
    name: preset(p, "name"),
    institution: preset(p, "institution"),
    mask: preset(p, "mask"),
    openingBalance: preset(p, "openingBalance"),
    openingBalanceOn: preset(p, "openingBalanceOn") || ws.today,
    interestRate: "",
    role: "",
  }),
  fromRecord: (a) => ({
    kind: a.kind,
    name: a.name,
    institution: a.institution,
    mask: text(a.mask),
    openingBalance: text(a.openingBalance),
    openingBalanceOn: a.openingBalanceOn,
    openedOn: a.openedOn,
    interestRate: text(a.interestRate),
    role: a.role,
    principal: text(a.principal),
    maturityDate: text(a.maturityDate),
    maturityAmount: text(a.maturityAmount),
    installment: text(a.installment),
    installmentsPaid: text(a.installmentsPaid),
    installmentsTotal: text(a.installmentsTotal),
  }),
  fields: (draft, ws) => {
    const kind = draftText(draft, "kind") as CashAccountKind;
    const deposit = isDepositKind(kind);
    const fields: FieldSpec[] = [
      { key: "kind", label: "Type", type: "select", options: CASH_ACCOUNT_KINDS, half: true },
      { key: "name", label: "Name", type: "text", half: true, maxLength: 80, placeholder: kind === "cash" ? "e.g. Wallet" : deposit ? "e.g. Tax-saver FD" : "e.g. Salary account" },
      { key: "institution", label: kind === "cash" ? "Kept at" : kind === "wallet" ? "App or provider" : "Bank", type: "text", half: kind !== "cash", maxLength: 80, placeholder: kind === "cash" ? "e.g. Home" : kind === "wallet" ? "e.g. Paytm" : "e.g. HDFC Bank" },
    ];
    if (kind !== "cash") fields.push({ key: "mask", label: "Last 4 digits", type: "text", optional: true, half: true, maxLength: 4, placeholder: "1234" });
    fields.push(
      {
        key: "openingBalance",
        label: deposit ? "Current value (₹)" : "Balance (₹)",
        type: "money",
        signed: !deposit,
        half: true,
        hint: deposit ? "Including the interest it has earned so far." : undefined,
      },
      {
        key: "openingBalanceOn",
        label: "As of",
        type: "date",
        half: true,
        max: ws.today,
        hint: deposit ? undefined : "Transactions you add from this day on move the balance.",
      },
    );
    if (deposit) {
      fields.push(
        { key: "principal", label: kind === "rd" ? "Paid in so far (₹)" : "Amount deposited (₹)", type: "money", half: true },
        { key: "interestRate", label: "Interest rate (% a year)", type: "number", optional: true, half: true },
        { key: "openedOn", label: "Opened on", type: "date", half: true, max: ws.today },
        { key: "maturityDate", label: "Matures on", type: "date", half: true },
        { key: "maturityAmount", label: "Maturity amount (₹)", type: "money", half: true },
      );
      if (kind === "rd") {
        fields.push(
          { key: "installment", label: "Monthly installment (₹)", type: "money", half: true },
          { key: "installmentsTotal", label: "Installments in all", type: "number", half: true },
          { key: "installmentsPaid", label: "Installments paid", type: "number", half: true },
        );
      }
    } else {
      fields.push({ key: "interestRate", label: "Interest rate (% a year)", type: "number", optional: true, half: true });
    }
    fields.push({ key: "role", label: "What it’s for", type: "text", optional: true, maxLength: 160, placeholder: deposit ? "e.g. Emergency reserve" : "e.g. Salary comes in; bills and SIPs go out" });
    return fields;
  },
  toInput: (draft) => {
    const kind = draftText(draft, "kind") as CashAccountKind;
    const deposit = isDepositKind(kind);
    const field = (key: string) => (deposit ? typed(draft, key) : undefined);
    return {
      kind,
      name: typed(draft, "name"),
      institution: typed(draft, "institution"),
      mask: kind === "cash" ? undefined : typed(draft, "mask"),
      openingBalance: typed(draft, "openingBalance"),
      openingBalanceOn: draft.openingBalanceOn,
      openedOn: deposit ? draft.openedOn : (draftText(draft, "openedOn") || draft.openingBalanceOn),
      interestRate: typed(draft, "interestRate"),
      role: typed(draft, "role"),
      liquid: !deposit,
      principal: field("principal"),
      maturityDate: field("maturityDate"),
      maturityAmount: field("maturityAmount"),
      installment: kind === "rd" ? typed(draft, "installment") : undefined,
      installmentsPaid: kind === "rd" ? typed(draft, "installmentsPaid") : undefined,
      installmentsTotal: kind === "rd" ? typed(draft, "installmentsTotal") : undefined,
    };
  },
};

/* ───────────── Credit cards ───────────── */

const card: FormSpec<"cards"> = {
  collection: "cards",
  intro: "Add what the card owes today. Spends and payments you record from then on move the outstanding.",
  blank: (ws, p) => ({
    name: preset(p, "name"),
    institution: preset(p, "institution"),
    network: preset(p, "network") || "Visa",
    mask: preset(p, "mask"),
    limit: "",
    outstanding: "0",
    openingBalanceOn: preset(p, "openingBalanceOn") || ws.today,
    statementDay: "",
    dueDay: "",
    rewardPoints: "",
    autopayFrom: "",
  }),
  fromRecord: (c) => ({
    name: c.name,
    institution: c.institution,
    network: c.network,
    mask: c.mask,
    limit: text(c.limit),
    outstanding: text(-c.openingBalance + 0),
    openingBalanceOn: c.openingBalanceOn,
    statementDay: text(c.statementDay),
    dueDay: text(c.dueDay),
    rewardPoints: c.rewardPoints ? text(c.rewardPoints) : "",
    autopayFrom: text(c.autopayFrom),
  }),
  fields: (_draft, ws) => [
    { key: "name", label: "Card name", type: "text", maxLength: 80, placeholder: "e.g. Regalia Gold" },
    { key: "institution", label: "Issuer", type: "text", half: true, maxLength: 80, placeholder: "e.g. HDFC Bank" },
    { key: "network", label: "Network", type: "select", options: CARD_NETWORKS, half: true },
    { key: "mask", label: "Last 4 digits", type: "text", half: true, maxLength: 4, placeholder: "1234" },
    { key: "limit", label: "Credit limit (₹)", type: "money", half: true },
    { key: "outstanding", errorKey: "openingBalance", label: "Owed now (₹)", type: "money", half: true, hint: "0 for a card with nothing due." },
    { key: "openingBalanceOn", label: "As of", type: "date", half: true, max: ws.today },
    { key: "statementDay", label: "Statement day", type: "number", half: true, placeholder: "1–31" },
    { key: "dueDay", label: "Payment due day", type: "number", half: true, placeholder: "1–31" },
    { key: "rewardPoints", label: "Reward points", type: "number", optional: true, half: true },
    { key: "autopayFrom", label: "Autopay from", type: "select", optional: true, none: "No autopay", options: spendingAccounts(ws), half: true },
  ],
  toInput: (draft) => ({
    name: typed(draft, "name"),
    institution: typed(draft, "institution"),
    network: draft.network,
    mask: typed(draft, "mask"),
    limit: typed(draft, "limit"),
    openingBalance: negated(draftText(draft, "outstanding")),
    openingBalanceOn: draft.openingBalanceOn,
    statementDay: typed(draft, "statementDay"),
    dueDay: typed(draft, "dueDay"),
    rewardPoints: typed(draft, "rewardPoints"),
    autopayFrom: draftText(draft, "autopayFrom") || undefined,
  }),
};

/* ───────────── Loans ───────────── */

const loan: FormSpec<"loans"> = {
  collection: "loans",
  intro: "The repayment schedule, interest and what is outstanding are worked out from these terms.",
  blocked: (ws) => (spendingAccounts(ws).length ? undefined : noAccount("A loan’s EMI")),
  blank: (ws) => ({ kind: "home", name: "", lender: "", mask: "", principal: "", rateType: "Floating", rate: "", tenureMonths: "", emi: "", firstEmi: "", debitAccountId: spendingAccounts(ws)[0]?.value ?? "", assetId: "", note: "" }),
  fromRecord: (l) => ({
    kind: l.kind,
    name: l.name,
    lender: l.lender,
    mask: text(l.mask),
    principal: text(l.principal),
    rateType: l.rateType,
    rate: text(l.rate),
    tenureMonths: text(l.tenureMonths),
    emi: text(l.emi),
    firstEmi: l.firstEmi,
    debitAccountId: l.debitAccountId,
    assetId: text(l.assetId),
    note: text(l.note),
  }),
  fields: (draft, ws) => {
    const free = draft.rateType === "Interest-free";
    const principal = Number(typed(draft, "principal").replace(/,/g, ""));
    const suggestion = standardEmi(principal, free ? 0 : Number(typed(draft, "rate")), Number(typed(draft, "tenureMonths")));
    return [
      { key: "kind", label: "Type", type: "select", options: LOAN_KINDS, half: true },
      { key: "name", label: "Name", type: "text", half: true, maxLength: 80, placeholder: "e.g. Home loan" },
      { key: "lender", label: "Lender", type: "text", half: true, maxLength: 80, placeholder: "e.g. SBI" },
      { key: "mask", label: "Loan account number", type: "text", optional: true, half: true, maxLength: 24 },
      { key: "principal", label: "Amount borrowed (₹)", type: "money", half: true },
      { key: "rateType", label: "Rate", type: "select", options: RATE_TYPES, half: true },
      ...(free ? [] : [{ key: "rate", label: "Interest rate (% a year)", type: "number", half: true } satisfies FieldSpec]),
      { key: "tenureMonths", label: "Tenure (months)", type: "number", half: true, placeholder: "e.g. 240" },
      {
        key: "emi",
        label: "EMI (₹)",
        type: "money",
        half: true,
        hint: suggestion > 0 ? `A standard EMI for these terms is ${formatMoney(suggestion)}.` : undefined,
      },
      { key: "firstEmi", errorKey: ["firstEmi", "emiDay"], label: "First EMI on", type: "date", half: true, hint: "Later EMIs fall on the same day each month." },
      { key: "debitAccountId", label: "EMI paid from", type: "select", options: spendingAccounts(ws) },
      ...(ws.assets.length ? [{ key: "assetId", label: "What it paid for", type: "select", optional: true, options: assets(ws) } satisfies FieldSpec] : []),
      { key: "note", label: "Note", type: "textarea", optional: true, maxLength: 1000 },
    ];
  },
  toInput: (draft) => ({
    kind: draft.kind,
    name: typed(draft, "name"),
    lender: typed(draft, "lender"),
    mask: typed(draft, "mask"),
    principal: typed(draft, "principal"),
    rateType: draft.rateType,
    rate: draft.rateType === "Interest-free" ? 0 : typed(draft, "rate"),
    tenureMonths: typed(draft, "tenureMonths"),
    emi: typed(draft, "emi"),
    firstEmi: draft.firstEmi,
    emiDay: draftText(draft, "firstEmi") ? Number(draftText(draft, "firstEmi").slice(8)) : undefined,
    debitAccountId: draft.debitAccountId,
    assetId: draftText(draft, "assetId") || undefined,
    note: typed(draft, "note"),
  }),
  saved: (l, ws, created) =>
    created && !ws.commitments.some((c) => c.link?.kind === "loan" && c.link.id === l.id)
      ? { message: `Loan added · ${l.name}`, action: { label: "Add EMI to bills", target: emiBill(l, ws) } }
      : { message: `Loan ${created ? "added" : "saved"} · ${l.name}` },
};

/** A bill for a loan's EMI, ready to add. */
export function emiBill(l: { id: string; name: string; emi: number; emiDay: number; firstEmi: ISODate; debitAccountId: string }, ws: Workspace) {
  return addRecord("commitments", {
    kind: "emi",
    name: `${l.name} EMI`,
    amount: l.emi,
    cadence: "Monthly",
    startsOn: l.firstEmi >= ws.today ? l.firstEmi : nextOnDay(ws.today, l.emiDay),
    payFromId: l.debitAccountId,
    autopay: true,
    link: `loan:${l.id}`,
  });
}

/* ───────────── Investments ───────────── */

const holding: FormSpec<"holdings"> = {
  collection: "holdings",
  intro: "A mutual fund, shares, gold, bonds, or retirement savings such as EPF, PPF or NPS. Update its value whenever you check it.",
  blank: (_ws, p) => ({ assetClass: preset(p, "assetClass") || "mf", type: "", name: "", platform: "", symbol: "", invested: "", current: "", units: "", avgCost: "", price: "", xirr: "", lockIn: "", note: "" }),
  fromRecord: (h) => ({
    assetClass: h.assetClass,
    type: h.type,
    name: h.name,
    platform: h.platform,
    symbol: text(h.symbol),
    invested: text(h.invested),
    current: text(h.current),
    units: text(h.units),
    avgCost: text(h.avgCost),
    price: text(h.price),
    xirr: text(h.xirr),
    lockIn: text(h.lockIn),
    note: text(h.note),
  }),
  fields: (draft) => {
    const units = Number(typed(draft, "units").replace(/,/g, ""));
    const price = Number(typed(draft, "price").replace(/,/g, ""));
    const worth = units > 0 && price > 0 ? units * price : 0;
    return [
      { key: "assetClass", label: "Asset class", type: "select", options: HOLDING_CLASSES, half: true },
      { key: "type", label: "Type", type: "text", half: true, maxLength: 60, placeholder: "e.g. Flexi cap fund" },
      { key: "name", label: "Name", type: "text", maxLength: 120, placeholder: "e.g. Parag Parikh Flexi Cap" },
      { key: "platform", label: "Held at", type: "text", half: true, maxLength: 80, placeholder: "e.g. Zerodha, Kuvera, EPFO" },
      { key: "symbol", label: "Ticker or folio", type: "text", optional: true, half: true, maxLength: 40 },
      { key: "invested", label: "Amount invested (₹)", type: "money", half: true },
      { key: "current", label: "Current value (₹)", type: "money", half: true, hint: worth ? `Units × price is ${formatMoney(worth)}.` : `As of today.` },
      { key: "units", label: "Units", type: "number", optional: true, half: true },
      { key: "price", label: "Latest price per unit (₹)", type: "number", optional: true, half: true },
      { key: "avgCost", label: "Average cost per unit (₹)", type: "number", optional: true, half: true },
      { key: "xirr", label: "XIRR (% a year)", type: "number", optional: true, half: true, hint: "As your platform reports it." },
      { key: "lockIn", label: "Lock-in", type: "text", optional: true, maxLength: 160, placeholder: "e.g. Locked until retirement" },
      { key: "note", label: "Note", type: "textarea", optional: true, maxLength: 1000 },
    ];
  },
  toInput: (draft, ws) => ({
    assetClass: draft.assetClass,
    type: typed(draft, "type"),
    name: typed(draft, "name"),
    platform: typed(draft, "platform"),
    symbol: typed(draft, "symbol"),
    invested: typed(draft, "invested"),
    current: typed(draft, "current"),
    units: typed(draft, "units"),
    price: typed(draft, "price"),
    avgCost: typed(draft, "avgCost"),
    xirr: typed(draft, "xirr"),
    lockIn: typed(draft, "lockIn"),
    note: typed(draft, "note"),
    // Whatever was entered is the value as of today.
    valuedOn: ws.today,
  }),
};

/* ───────────── Property, vehicles, gold ───────────── */

const asset: FormSpec<"assets"> = {
  collection: "assets",
  intro: "Property, vehicles and physical gold count towards your net worth at the value you give them.",
  blank: (_ws, p) => ({ kind: preset(p, "kind") || "real_estate", name: "", acquiredOn: "", cost: "", currentValue: "", detail: "", valuationNote: "", loanId: "", policyId: "" }),
  fromRecord: (a) => ({
    kind: a.kind,
    name: a.name,
    acquiredOn: a.acquiredOn,
    cost: text(a.cost),
    currentValue: text(a.currentValue),
    detail: a.detail,
    valuationNote: a.valuationNote,
    loanId: text(a.loanId),
    policyId: text(a.policyId),
  }),
  fields: (_draft, ws) => [
    { key: "kind", label: "Type", type: "select", options: ASSET_KINDS, half: true },
    { key: "name", label: "Name", type: "text", half: true, maxLength: 120, placeholder: "e.g. 2BHK, Whitefield" },
    { key: "acquiredOn", label: "Bought on", type: "date", half: true, max: ws.today },
    { key: "cost", label: "What it cost (₹)", type: "money", half: true },
    { key: "currentValue", label: "Worth now (₹)", type: "money", half: true },
    { key: "detail", label: "Description", type: "text", optional: true, maxLength: 300, placeholder: "e.g. 1,150 sq ft, registered 2021" },
    { key: "valuationNote", label: "How you valued it", type: "text", optional: true, maxLength: 300, placeholder: "e.g. Recent sales in the same society" },
    ...(ws.loans.length ? [{ key: "loanId", label: "Loan against it", type: "select", optional: true, options: loans(ws), half: true } satisfies FieldSpec] : []),
    ...(ws.policies.length ? [{ key: "policyId", label: "Insured by", type: "select", optional: true, options: policies(ws), half: true } satisfies FieldSpec] : []),
  ],
  toInput: (draft) => ({
    kind: draft.kind,
    name: typed(draft, "name"),
    acquiredOn: draft.acquiredOn,
    cost: typed(draft, "cost"),
    currentValue: typed(draft, "currentValue"),
    detail: typed(draft, "detail"),
    valuationNote: typed(draft, "valuationNote"),
    loanId: draftText(draft, "loanId") || undefined,
    policyId: draftText(draft, "policyId") || undefined,
  }),
};

/* ───────────── Insurance ───────────── */

const policy: FormSpec<"policies"> = {
  collection: "policies",
  blank: () => ({ kind: "health", name: "", insurer: "", policyNo: "", cover: "", frequency: "Yearly", premium: "", startedOn: "", renewsOn: "", insured: "", nominee: "", payFromId: "", assetId: "", features: "" }),
  fromRecord: (p) => ({
    kind: p.kind,
    name: p.name,
    insurer: p.insurer,
    policyNo: p.policyNo,
    cover: text(p.cover),
    frequency: p.frequency,
    premium: text(p.premium),
    startedOn: p.startedOn,
    renewsOn: p.renewsOn,
    insured: p.insured,
    nominee: text(p.nominee),
    payFromId: text(p.payFromId),
    assetId: text(p.assetId),
    features: p.features.join("\n"),
  }),
  fields: (draft, ws) => {
    const paid = draft.frequency !== "Employer-paid";
    const kind = draftText(draft, "kind");
    return [
      { key: "kind", label: "Type", type: "select", options: POLICY_KINDS, half: true },
      { key: "name", label: "Plan name", type: "text", half: true, maxLength: 120, placeholder: "e.g. Optima Secure" },
      { key: "insurer", label: "Insurer", type: "text", half: true, maxLength: 80, placeholder: "e.g. HDFC ERGO" },
      { key: "policyNo", label: "Policy number", type: "text", optional: true, half: true, maxLength: 60 },
      { key: "cover", label: kind === "vehicle" ? "Insured value (₹)" : "Cover (₹)", type: "money", half: true },
      { key: "frequency", label: "Premium", type: "select", options: POLICY_FREQUENCIES, half: true },
      ...(paid
        ? [
            { key: "premium", label: "Yearly premium (₹)", type: "money", half: true } satisfies FieldSpec,
            { key: "payFromId", label: "Paid from", type: "select", optional: true, options: payers(ws), half: true } satisfies FieldSpec,
          ]
        : []),
      { key: "startedOn", label: "Policy since", type: "date", half: true },
      { key: "renewsOn", label: "Renews on", type: "date", half: true },
      { key: "insured", label: "Who is covered", type: "text", maxLength: 160, placeholder: "e.g. You, spouse and daughter" },
      { key: "nominee", label: "Nominee", type: "text", optional: true, half: true, maxLength: 120 },
      ...((kind === "vehicle" || kind === "home") && ws.assets.length
        ? [{ key: "assetId", label: "Covers", type: "select", optional: true, options: assets(ws), half: true } satisfies FieldSpec]
        : []),
      { key: "features", label: "What it covers", type: "textarea", optional: true, hint: "One item per line, such as room rent limits or riders.", maxLength: 6000 },
    ];
  },
  toInput: (draft) => {
    const paid = draft.frequency !== "Employer-paid";
    return {
      kind: draft.kind,
      name: typed(draft, "name"),
      insurer: typed(draft, "insurer"),
      policyNo: typed(draft, "policyNo"),
      cover: typed(draft, "cover"),
      frequency: draft.frequency,
      premium: paid ? typed(draft, "premium") : 0,
      payFromId: paid ? draftText(draft, "payFromId") || undefined : undefined,
      startedOn: draft.startedOn,
      renewsOn: draft.renewsOn,
      insured: typed(draft, "insured"),
      nominee: typed(draft, "nominee"),
      assetId: draftText(draft, "assetId") || undefined,
      features: draftText(draft, "features")
        .split("\n")
        .map((f) => f.trim())
        .filter(Boolean),
    };
  },
  saved: (p, ws, created) =>
    created && p.premium > 0 && p.payFromId && ws.categories.length
      ? {
          message: `Policy added · ${p.name}`,
          action: {
            label: "Add premium to bills",
            target: addRecord("commitments", {
              kind: "insurance",
              name: `${p.name} premium`,
              amount: p.premium,
              cadence: "Yearly",
              startsOn: p.renewsOn,
              payFromId: p.payFromId,
              link: `policy:${p.id}`,
            }),
          },
        }
      : { message: `Policy ${created ? "added" : "saved"} · ${p.name}` },
};

/* ───────────── Goals ───────────── */

const goal: FormSpec<"goals"> = {
  collection: "goals",
  intro: "Set a target, then earmark money already in your accounts or investments for it.",
  blank: () => ({ name: "", kind: "emergency", status: "on_track", target: "", targetDate: "", monthlyPlan: "", allocations: [], note: "" }),
  fromRecord: (g) => ({
    name: g.name,
    kind: g.kind,
    status: g.status,
    target: text(g.target),
    targetDate: g.targetDate,
    monthlyPlan: g.monthlyPlan ? text(g.monthlyPlan) : "",
    allocations: g.allocations.map((a) => ({ key: `${a.ref.kind}:${a.ref.id}`, ref: `${a.ref.kind}:${a.ref.id}`, amount: text(a.amount) })),
    note: g.note,
  }),
  fields: (_draft, ws) => [
    { key: "name", label: "Name", type: "text", maxLength: 80, placeholder: "e.g. Emergency fund" },
    { key: "kind", label: "Type", type: "select", options: GOAL_KINDS, half: true },
    { key: "status", label: "How it’s going", type: "select", options: GOAL_STATUSES, half: true },
    { key: "target", label: "Target (₹)", type: "money", half: true },
    { key: "targetDate", label: "By", type: "date", half: true, min: ws.today },
    { key: "monthlyPlan", label: "Saving each month (₹)", type: "money", optional: true, half: true },
    {
      key: "allocations",
      label: "Money set aside",
      type: "allocations",
      hint: "Part or all of an account or investment that counts towards this goal.",
      refs: [
        ...ws.cashAccounts.map((a) => ({ value: `account:${a.id}`, label: ws.ledgerAccountName(a.id) })),
        ...ws.holdings.map((h) => ({ value: `holding:${h.id}`, label: h.name })),
      ],
    },
    { key: "note", label: "Note", type: "textarea", optional: true, maxLength: 1000 },
  ],
  toInput: (draft) => ({
    name: typed(draft, "name"),
    kind: draft.kind,
    status: draft.status,
    target: typed(draft, "target"),
    targetDate: draft.targetDate,
    monthlyPlan: typed(draft, "monthlyPlan"),
    allocations: ((draft.allocations as AllocationDraft[] | undefined) ?? [])
      .filter((a) => a.ref)
      .map((a) => {
        const [kind, id] = a.ref.split(":");
        return { ref: { kind, id }, amount: a.amount.trim() ? Number(a.amount.replace(/,/g, "")) : 0 };
      }),
    note: typed(draft, "note"),
  }),
};

/* ───────────── Bills ───────────── */

const bill: FormSpec<"commitments"> = {
  collection: "commitments",
  intro: "A bill that comes round on a schedule: rent, utilities, subscriptions, EMIs, SIPs, premiums. Each one appears on the calendar when it is due.",
  blocked: (ws) =>
    !ws.ledgerAccountIds.length
      ? noAccount("A bill")
      : !ws.categories.length
        ? { message: "A bill needs a category. Add your categories first.", action: { label: "Add a category", target: addRecord("categories") } }
        : undefined,
  blank: (ws, p) => {
    const kind = (preset(p, "kind") || "utility") as CommitmentKind;
    const startsOn = preset(p, "startsOn");
    return {
      name: preset(p, "name"),
      kind,
      amount: preset(p, "amount"),
      variable: p?.variable === true,
      cadence: preset(p, "cadence") || "Monthly",
      startsOn,
      payFromId: preset(p, "payFromId") || ws.ledgerAccountIds[0] || "",
      autopay: p?.autopay === true,
      categoryId: preset(p, "categoryId") || suggestedCategory(kind, ws.categories) || "",
      link: preset(p, "link"),
    };
  },
  fromRecord: (c) => ({
    name: c.name,
    kind: c.kind,
    amount: text(c.amount),
    variable: c.variable,
    cadence: c.cadence,
    startsOn: text(c.startsOn),
    payFromId: c.payFromId,
    autopay: c.autopay,
    categoryId: c.categoryId,
    link: linkText(c.link),
  }),
  fields: (draft, ws, editing) => {
    const links = linkChoices(ws);
    const kind = draftText(draft, "kind");
    return [
      { key: "name", label: "Name", type: "text", maxLength: 80, placeholder: "e.g. Electricity, Netflix, Rent" },
      { key: "kind", label: "Type", type: "select", options: kind === "card" ? [{ value: "card", label: "Card bill" }] : BILL_KINDS, half: true },
      { key: "amount", label: draftBool(draft, "variable") ? "Usual amount (₹)" : "Amount (₹)", type: "money", half: true },
      { key: "cadence", label: "Repeats", type: "select", options: CADENCES, half: true },
      {
        key: "startsOn",
        errorKey: ["startsOn", "day"],
        label: editing ? "First due date" : "Next due on",
        type: "date",
        half: true,
        optional: editing && kind === "card",
        hint: "Later bills fall on the same day of the month.",
      },
      { key: "variable", label: "The amount changes each time", type: "checkbox" },
      { key: "payFromId", label: "Paid from", type: "select", options: payers(ws), half: true },
      { key: "categoryId", label: "Category", type: "select", options: categories(ws, ["commitments", "essentials"]), half: true },
      { key: "autopay", label: "Paid automatically", type: "checkbox", hint: "Autopay, NACH or a standing instruction. Manual bills remind you before they’re due." },
      ...(links.length ? [{ key: "link", label: "For", type: "select", optional: true, none: "Nothing in particular", options: links } satisfies FieldSpec] : []),
    ];
  },
  toInput: (draft) => {
    const startsOn = draftText(draft, "startsOn");
    return {
      name: typed(draft, "name"),
      kind: draft.kind,
      amount: typed(draft, "amount"),
      variable: draftBool(draft, "variable"),
      cadence: draft.cadence,
      startsOn: startsOn || undefined,
      day: startsOn ? Number(startsOn.slice(8)) : undefined,
      payFromId: draft.payFromId,
      autopay: draftBool(draft, "autopay"),
      categoryId: draft.categoryId,
      link: linkFrom(draftText(draft, "link")),
    };
  },
  saved: (c, _ws, created) => ({ message: created ? `Bill added · ${c.name}. It shows on the calendar when due.` : `Bill saved · ${c.name}` }),
};

/** The form for each collection. Transactions have their own form, with kinds and transfers. */
export const FORM_SPECS: { [C in Exclude<Collection, "transactions">]: FormSpec<C> } = {
  categories: category,
  accounts: account,
  cards: card,
  loans: loan,
  holdings: holding,
  assets: asset,
  policies: policy,
  goals: goal,
  commitments: bill,
};

/** The form spec for a collection, for screens that pick one at run time. */
export function formSpec(collection: Exclude<Collection, "transactions">): FormSpec<Collection> {
  return FORM_SPECS[collection] as unknown as FormSpec<Collection>;
}
