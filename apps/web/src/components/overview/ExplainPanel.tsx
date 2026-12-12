"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import type { ExplainTopic, Insight } from "@myfinancespace/core/insights";
import type { Overview } from "@myfinancespace/core/overview";
import { FLOW_DEFINITIONS, type Flows } from "@myfinancespace/core/flows";
import { COMPONENT_LABELS } from "@myfinancespace/core/wealth";
import { formatDate, formatMonth, formatPct } from "@myfinancespace/core/format";
import { Money } from "@/components/ui/money";
import { DateMark, SeverityIcon, Tag } from "@/components/ui/primitives";
import { cx } from "@/components/ui/cx";
import { useWorkspace } from "@/components/workspace/data";
import { useLedger, useUI } from "@/components/workspace/state";
import { usePayOccurrence } from "@/components/workspace/actions";
import { useDrill, useOverview } from "./useOverview";
import { Drivers } from "./WealthPanel";
import { useInsightActions, whenText } from "./AttentionCenter";

const day = (iso: string) => formatDate(iso, "d MMM").replace(/^0/, "");

export const EXPLAIN_TITLES: Record<ExplainTopic, string> = {
  "net-worth": "Net worth",
  liquid: "Liquid cash",
  "safe-to-spend": "Safe to spend",
  income: "Income",
  spending: "Spending",
  "cash-flow": "Net cash flow",
  "savings-rate": "Savings rate",
  outlook: "Next 30 days",
  obligations: "Bills and income",
  freshness: "How current your records are",
  insight: "Insight",
  merchant: "Merchant",
};

/** How a figure on the overview is worked out, with every value behind it: the page's table view. */
export function ExplainPanel({ topic, itemKey }: { topic: ExplainTopic; itemKey?: string }) {
  const ov = useOverview();
  let body: ReactNode;
  switch (topic) {
    case "net-worth":
      body = <NetWorthExplain ov={ov} />;
      break;
    case "liquid":
      body = <LiquidExplain ov={ov} />;
      break;
    case "safe-to-spend":
      body = <SafeExplain ov={ov} />;
      break;
    case "income":
    case "spending":
    case "cash-flow":
    case "savings-rate":
      body = <FlowsExplain ov={ov} topic={topic} />;
      break;
    case "outlook":
      body = <OutlookExplain ov={ov} />;
      break;
    case "obligations":
      body = <ObligationsExplain ov={ov} />;
      break;
    case "freshness":
      body = <FreshnessExplain ov={ov} />;
      break;
    case "insight":
      body = <InsightExplain ov={ov} id={itemKey ?? ""} />;
      break;
    case "merchant":
      body = <MerchantExplain ov={ov} merchantKey={itemKey ?? ""} />;
      break;
  }
  return <div className="px-5 py-4">{body}</div>;
}

/* ───────────── Pieces ───────────── */

function Head({ title, figure, sub }: { title: string; figure?: ReactNode; sub?: ReactNode }) {
  return (
    <div className="mb-4">
      <h2 className="text-lg font-semibold text-ink">{title}</h2>
      {figure !== undefined && <div className="figure mt-1 text-3xl text-ink">{figure}</div>}
      {sub && <p className="mt-1 text-sm text-ink-3">{sub}</p>}
    </div>
  );
}

function Rows({ rows, className }: { rows: [ReactNode, ReactNode, ReactNode?][]; className?: string }) {
  return (
    <table className={cx("w-full text-sm", className)}>
      <tbody>
        {rows.map(([k, v, w], i) => (
          <tr key={i} className="border-b border-rule last:border-b-0">
            <th scope="row" className="py-1.5 pr-3 text-left font-normal text-ink-2">
              {k}
            </th>
            <td className="num py-1.5 text-right text-ink">{v}</td>
            {w !== undefined && <td className="num w-24 py-1.5 pl-3 text-right text-ink-3">{w}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="mt-3 text-xs leading-relaxed text-ink-3">{children}</p>;
}

function Sub({ children }: { children: ReactNode }) {
  return <h3 className="mt-5 mb-1 text-sm font-semibold text-ink">{children}</h3>;
}

function TxnList({ ids, limit = 12 }: { ids: string[]; limit?: number }) {
  const { txns } = useLedger();
  const ws = useWorkspace();
  const { inspect } = useUI();
  const byId = new Map(txns.map((t) => [t.id, t]));
  const list = ids
    .map((id) => byId.get(id))
    .filter((t) => t !== undefined)
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  if (!list.length) return null;
  return (
    <ul>
      {list.slice(0, limit).map((t) => (
        <li key={t.id}>
          <button type="button" className="flex w-full items-center gap-3 border-b border-rule py-1.5 text-left last:border-b-0 hover:bg-paper-2" onClick={() => inspect({ kind: "transaction", id: t.id }, { push: true })}>
            <DateMark date={t.date} className="w-[50px] shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-ink">{t.description}</span>
              <span className="block truncate text-xs text-ink-3">{ws.ledgerAccountShort(t.accountId)}</span>
            </span>
            <Money value={t.amount} tone="flow" className="num text-sm" />
          </button>
        </li>
      ))}
      {list.length > limit && <li className="pt-1.5 text-xs text-ink-3">{`and ${list.length - limit} more`}</li>}
    </ul>
  );
}

/* ───────────── Topics ───────────── */

function NetWorthExplain({ ov }: { ov: Overview }) {
  const mv = ov.movement;
  return (
    <>
      <Head
        title="Net worth"
        figure={<Money value={mv.to.netWorth} />}
        sub={`Everything you own less everything you owe${
          ov.freshness.state === "current" || !ov.freshness.lastActivity ? `, as of ${day(mv.to.date)}` : `, from records to ${day(ov.freshness.through)}`
        }. Card credit you haven't used is not counted.`}
      />
      <Rows
        rows={[
          [<span key="h" className="label">Part</span>, <span key="a" className="label">{mv.from ? day(mv.from.date) : ""}</span>, <span key="b" className="label">Now</span>],
          ...mv.components.map((c): [ReactNode, ReactNode, ReactNode] => [
            COMPONENT_LABELS[c.key],
            mv.from ? <Money key="f" value={c.key === "liabilities" ? -Math.abs(c.from) : c.from} compact /> : "—",
            <Money key="t" value={c.key === "liabilities" ? -Math.abs(c.to) : c.to} compact className="text-ink" />,
          ]),
        ]}
      />
      <Drivers mv={mv} />
      {mv.ledger && (
        <>
          <Sub>From your records, {`${day(mv.ledger.from)} to ${day(mv.ledger.to)}`}</Sub>
          <Rows
            rows={[
              ["Income", <Money key="i" value={mv.ledger.income} />],
              ["Spending", <Money key="s" value={-mv.ledger.spending} />],
              ["Loan interest", <Money key="n" value={-mv.ledger.interest} />],
              ["Put into investments", <Money key="c" value={mv.ledger.contributions} />],
              ["Bought assets", <Money key="a" value={mv.ledger.assetPurchases} />],
            ]}
          />
          <Note>
            Investment growth is the change in what investments are worth less the money you put in, so buying a fund is never counted as growth. What is left over, such as payroll contributions to EPF, interest
            credited to deposits or a valuation you haven&rsquo;t updated, shows as not explained by your records.
          </Note>
        </>
      )}
      <Link href="/net-worth" className="btn mt-4">
        Open net worth
      </Link>
    </>
  );
}

function LiquidExplain({ ov }: { ov: Overview }) {
  const ws = useWorkspace();
  const { txns } = useLedger();
  const { inspect } = useUI();
  const row = (id: string): [ReactNode, ReactNode] => [
    <button key={id} type="button" className="hover:text-pen hover:underline" onClick={() => inspect({ kind: "account", id }, { push: true })}>
      {ws.ledgerAccountShort(id)}
    </button>,
    <Money key="v" value={ws.accountBalance(id, txns)} />,
  ];
  return (
    <>
      <Head title="Liquid cash" figure={<Money value={ov.pools.liquid} />} sub="Savings, current accounts and cash you can reach today. Fixed deposits and investments are not counted." />
      <Sub>Spendable</Sub>
      {ov.pools.spendableIds.length ? <Rows rows={ov.pools.spendableIds.map(row)} /> : <p className="text-sm text-ink-3">None.</p>}
      {ov.pools.reserveIds.length > 0 && (
        <>
          <Sub>Held for goals</Sub>
          <Rows rows={ov.pools.reserveIds.map(row)} />
          <Note>Accounts linked to a goal are kept out of safe to spend and the outlook. Unlink the goal to count them.</Note>
        </>
      )}
      <Sub>Not counted</Sub>
      <Rows
        rows={[
          ["Fixed and recurring deposits", <Money key="d" value={ov.pools.deposits} />],
          ["Unused card credit", <Money key="c" value={ov.pools.creditAvailable} />],
        ]}
      />
      <Note>Card credit is a loan you can take, not money you have, so it is never added to cash.</Note>
    </>
  );
}

function SafeExplain({ ov }: { ov: Overview }) {
  const s = ov.safe;
  const pay = usePayOccurrence();
  const ws = useWorkspace();
  return (
    <>
      <Head
        title="Safe to spend"
        figure={<Money value={s.amount} />}
        sub={`What you can spend until ${day(s.through)}${s.basis === "income" && s.income ? `, when ${s.income.label.toLowerCase()} is next due` : ", the end of the month"}, after everything already committed.`}
      />
      <Rows
        rows={[
          ["Spendable cash", <Money key="s" value={s.spendable} />],
          ["Less bills, EMIs, SIPs and transfers due", <Money key="h" value={-s.held} />],
          [<strong key="k">Safe to spend</strong>, <Money key="v" value={s.amount} className="font-semibold" />],
          ...(s.perDay !== null ? ([["A day, over " + s.days + " days", <Money key="d" value={s.perDay} />]] as [ReactNode, ReactNode][]) : []),
        ]}
      />
      {s.heldItems.length > 0 && (
        <>
          <Sub>Held back</Sub>
          <ul>
            {s.heldItems.map((h, i) => {
              const occ = h.occurrenceId ? ws.occurrences.find((o) => o.id === h.occurrenceId) : undefined;
              return (
                <li key={i} className="flex items-center gap-3 border-b border-rule py-1.5 last:border-b-0">
                  <DateMark date={h.date} tone={h.pastDue ? "due" : "default"} className="w-[50px] shrink-0" />
                  <span className="min-w-0 flex-1 truncate text-sm text-ink">
                    {h.label}
                    {h.pastDue && <span className="text-xs text-ink-3"> · past its date</span>}
                  </span>
                  <Money value={h.amount} className="num text-sm" />
                  {occ && h.pastDue && (
                    <button type="button" className="btn btn-sm h-6 px-2" onClick={() => pay(occ)}>
                      Paid
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      <Note>Everyday spending is what this figure is for, so it isn&rsquo;t taken out. Accounts held for goals and card credit are not counted.</Note>
    </>
  );
}

function FlowsExplain({ ov, topic }: { ov: Overview; topic: "income" | "spending" | "cash-flow" | "savings-rate" }) {
  const cur = ov.flows.current;
  const base = ov.flows.baseline;
  const p = ov.period;
  const line = (label: string, pick: (f: Flows) => number, sign = 1): [ReactNode, ReactNode, ReactNode] => [
    label,
    cur ? <Money key="c" value={sign * pick(cur)} /> : "—",
    base ? <Money key="b" value={sign * pick(base)} compact /> : "—",
  ];
  const rate = (f: Flows | null) => (f && f.savingsRate !== null ? formatPct(f.savingsRate * 100, { decimals: 1 }) : "—");
  const def = topic === "income" ? FLOW_DEFINITIONS.income : topic === "spending" ? FLOW_DEFINITIONS.spending : topic === "cash-flow" ? FLOW_DEFINITIONS.netCashFlow : FLOW_DEFINITIONS.savingsRate;
  return (
    <>
      <Head title={EXPLAIN_TITLES[topic]} sub={`${p.label}. ${def}`} />
      {!cur ? (
        <p className="text-sm text-ink-3">{`No transactions are recorded for ${p.label} yet, so there is nothing to work out. That is not the same as zero.`}</p>
      ) : (
        <Rows
          rows={[
            [<span key="h" className="label">Item</span>, <span key="a" className="label">{p.label}</span>, <span key="b" className="label">{p.comparison ? "Usual" : ""}</span>],
            line("Income", (f) => f.income),
            line("Spending", (f) => f.spending, -1),
            line("Loan interest", (f) => f.interest, -1),
            line("Loan principal", (f) => f.emi - f.interest, -1),
            line("Invested", (f) => f.invested, -1),
            line("Net cash flow", (f) => f.netCashFlow),
            line("Saved", (f) => f.saved),
            ["Savings rate", rate(cur), rate(base)],
          ]}
        />
      )}
      {p.comparison && <Note>{`Usual is the ${p.comparison.label}, so a month in progress is compared with the same days of earlier months, never with whole months.`}</Note>}
      {cur && cur.pending > 0 && <Note>{`${cur.pending} of these ${cur.count} transactions are still pending.`}</Note>}
      <Sub>Definitions</Sub>
      <dl className="space-y-1.5 text-xs text-ink-3">
        {(["income", "spending", "emi", "invested", "internal", "saved"] as const).map((k) => (
          <div key={k}>
            <dt className="inline font-semibold text-ink-2">{{ income: "Income", spending: "Spending", emi: "EMIs", invested: "Invested", internal: "Not counted", saved: "Saved" }[k]}: </dt>
            <dd className="inline">{FLOW_DEFINITIONS[k]}</dd>
          </div>
        ))}
      </dl>
      {ov.months.length > 0 && (
        <>
          <Sub>Complete months</Sub>
          <table className="w-full text-sm">
            <thead>
              <tr className="label">
                <th className="py-1 text-left font-medium">Month</th>
                <th className="py-1 text-right font-medium">In</th>
                <th className="py-1 text-right font-medium">Spent</th>
                <th className="py-1 text-right font-medium">Saved</th>
                <th className="py-1 text-right font-medium">Rate</th>
              </tr>
            </thead>
            <tbody>
              {ov.months.slice(-6).map((m) => (
                <tr key={m.month} className="num border-t border-rule">
                  <td className="py-1.5 text-ink-2">{formatMonth(m.month, "MMM yyyy")}</td>
                  <td className="py-1.5 text-right">
                    <Money value={m.income} compact />
                  </td>
                  <td className="py-1.5 text-right">
                    <Money value={m.spending} compact />
                  </td>
                  <td className="py-1.5 text-right">
                    <Money value={m.saved} compact />
                  </td>
                  <td className="py-1.5 text-right">{m.savingsRate === null ? "—" : formatPct(m.savingsRate * 100, { decimals: 0 })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </>
  );
}

function OutlookExplain({ ov }: { ov: Overview }) {
  const p = ov.projection;
  return (
    <>
      <Head title="Next 30 days" sub={`Spendable cash from ${day(p.from)} to ${day(p.to)}, with ${p.confidence} confidence.`} />
      <Rows
        rows={[
          [<span key="h" className="label">Day</span>, <span key="e" className="label">Expected</span>, <span key="r" className="label">Cautious</span>],
          ["Today", <Money key="o" value={p.opening} />, <Money key="o2" value={p.opening} compact />],
          [`Month end, ${day(p.monthEnd)}`, <Money key="m" value={p.atMonthEnd.expected} />, <Money key="m2" value={p.atMonthEnd.low} compact />],
          [day(p.to), <Money key="e" value={p.atEnd.expected} />, <Money key="e2" value={p.atEnd.low} compact />],
          [`Lowest, ${day(p.lowest.date)}`, "", <Money key="l" value={p.lowest.value} compact />],
        ]}
      />
      <Sub>Usual spending a day</Sub>
      <Rows
        rows={[
          ["Easy", <Money key="l" value={p.rate.low} />],
          ["Expected", <Money key="e" value={p.rate.expected} />],
          ["Cautious", <Money key="h" value={p.rate.high} />],
        ]}
      />
      <Sub>Assumptions</Sub>
      <ul className="list-disc space-y-1 pl-4 text-sm text-ink-2">
        {p.assumptions.map((a) => (
          <li key={a}>{a}</li>
        ))}
      </ul>
      {p.events.length > 0 && (
        <>
          <Sub>Known bills and income</Sub>
          <ul>
            {p.events.map((e, i) => (
              <li key={i} className="flex items-center gap-3 border-b border-rule py-1.5 last:border-b-0">
                <DateMark date={e.date} tone={e.pastDue ? "due" : "default"} className="w-[50px] shrink-0" />
                <span className="min-w-0 flex-1 truncate text-sm text-ink">{e.label}</span>
                {e.certainty === "estimated" && <Tag>Estimate</Tag>}
                <Money value={e.amount} sign="always" tone="flow" className="num text-sm" />
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function ObligationsExplain({ ov }: { ov: Overview }) {
  const s = ov.schedule;
  const { inspect } = useUI();
  const status = { overdue: "Overdue", unconfirmed: "Not recorded", due: "To pay", scheduled: "Autopay" } as const;
  return (
    <>
      <Head title="Bills and income" sub={`Unpaid bills from the last 60 days and the next ${s.days}, and the income and transfers that usually arrive.`} />
      <Rows
        rows={[
          ["Overdue", <Money key="o" value={s.overdue.amount} />, `${s.overdue.count}`],
          ["Autopay past date, nothing recorded", <Money key="u" value={s.unconfirmed.amount} />, `${s.unconfirmed.count}`],
          ["Next 7 days", <Money key="w" value={s.week.amount} />, `${s.week.count}`],
          ["Later", <Money key="l" value={s.later.amount} />, `${s.later.count}`],
          ["From spendable cash", <Money key="c" value={s.cashOut} />],
          ["On credit cards", <Money key="k" value={s.onCards} />],
          ["Income expected", <Money key="i" value={s.incomeIn} />],
        ]}
      />
      {s.unconfirmed.count > 0 && (
        <Note>
          Autopay bills past their date with no debit in your records are probably paid; the debit just hasn&rsquo;t been recorded. They are still counted as leaving today, so nothing is
          overstated.
        </Note>
      )}
      <Sub>Every bill</Sub>
      <ul>
        {s.items.map((o) => (
          <li key={o.occurrenceId}>
            <button type="button" className="flex w-full items-center gap-3 border-b border-rule py-1.5 text-left last:border-b-0 hover:bg-paper-2" onClick={() => inspect({ kind: "commitment", id: o.occurrenceId }, { push: true })}>
              <DateMark date={o.date} tone={o.status === "overdue" ? "due" : "default"} className="w-[50px] shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-ink">{o.name}</span>
                <span className="block text-xs text-ink-3">{`${status[o.status]}${o.certainty === "estimated" ? " · estimate" : ""}`}</span>
              </span>
              <Money value={o.amount} className="num text-sm" />
            </button>
          </li>
        ))}
      </ul>
      <Link href="/calendar" className="btn mt-4">
        Open the calendar
      </Link>
    </>
  );
}

function FreshnessExplain({ ov }: { ov: Overview }) {
  const f = ov.freshness;
  const ws = useWorkspace();
  const { inspect } = useUI();
  const accounts = Object.entries(f.accountActivity).sort((a, b) => (a[1] < b[1] ? -1 : 1));
  return (
    <>
      <Head
        title="How current your records are"
        sub={
          f.lastActivity
            ? `The last transaction is from ${day(f.lastActivity)}${f.daysSince ? `, ${f.daysSince} days ago` : ""}. Balances are as of that day; nothing after it is assumed.`
            : "No transactions are recorded yet."
        }
      />
      <Rows
        rows={[
          ["Records begin", day(f.ledgerStart)],
          ["Complete months", f.completeMonths.length ? `${formatMonth(f.completeMonths[0], "MMM yyyy")} to ${formatMonth(f.completeMonths[f.completeMonths.length - 1], "MMM yyyy")}` : "None yet"],
          ["Last month-end net worth", f.lastSnapshot ? formatMonth(f.lastSnapshot, "MMM yyyy") : "None yet"],
          ["Prices not updated in a week", f.valuations.stale ? <Money key="v" value={f.valuations.value} compact /> : "None"],
        ]}
      />
      {f.missingSnapshots.length > 0 && <Note>{`No month-end figure for ${f.missingSnapshots.map((m) => formatMonth(m, "MMM yyyy")).join(", ")}.`}</Note>}
      {accounts.length > 0 && (
        <>
          <Sub>Last transaction, by account</Sub>
          <Rows
            rows={accounts.map(([id, date]) => [
              <button key={id} type="button" className="hover:text-pen hover:underline" onClick={() => inspect({ kind: "account", id }, { push: true })}>
                {ws.ledgerAccountShort(id)}
              </button>,
              day(date),
            ])}
          />
        </>
      )}
      <button type="button" className="btn btn-primary mt-4" onClick={() => inspect({ kind: "new-transaction", id: "new" })}>
        Add a transaction
      </button>
    </>
  );
}

function InsightExplain({ ov, id }: { ov: Overview; id: string }) {
  const drill = useDrill();
  const ws = useWorkspace();
  const pay = usePayOccurrence();
  const i = ov.insights.all.find((x) => x.id === id);
  if (!i) return <Head title="This no longer applies" sub="The records changed and this finding no longer holds." />;
  const occ = i.action.pay ? ws.occurrences.find((o) => o.id === i.action.pay) : undefined;
  const when = whenText(i);
  return (
    <>
      <div className="mb-3 flex items-start gap-2.5">
        <span className="mt-1">
          <SeverityIcon severity={i.severity} size={17} />
        </span>
        <h2 className="text-lg leading-snug font-semibold text-ink">{i.headline}</h2>
      </div>
      <div className="mb-3 flex flex-wrap gap-1.5">
        {when && <Tag tone={i.days !== undefined && i.days <= 0 ? "red" : "neutral"}>{when}</Tag>}
        {i.impact !== undefined && i.impact >= 1 && i.root !== "data" && i.severity !== "positive" && (
          <Tag>
            <Money value={i.impact} compact />{" "}
            {i.kind === "goal-behind" || i.kind === "goals-behind" ? "a month short" : i.question === "progress" ? "short" : "at stake"}
          </Tag>
        )}
        <Tag>{i.confidence >= 0.9 ? "From your records" : i.confidence >= 0.75 ? "Likely" : "Possible"}</Tag>
        {i.merged ? <Tag>{`Groups ${i.merged + 1} findings`}</Tag> : null}
      </div>
      <ul className="list-disc space-y-1.5 pl-4 text-sm text-ink-2">
        {i.evidence.map((e, k) => (
          <li key={k}>{e}</li>
        ))}
      </ul>
      {i.context && <Note>{i.context}</Note>}
      <div className="mt-4 flex flex-wrap gap-2">
        {occ && (
          <button type="button" className="btn btn-primary" onClick={() => pay(occ)}>
            Mark paid
          </button>
        )}
        {!(occ && i.action.label === "Mark paid") && (
          <button type="button" className={cx("btn", !occ && "btn-primary")} onClick={() => drill(i.action.target, { push: true })}>
            {i.action.label}
          </button>
        )}
        {i.secondary && (
          <button type="button" className="btn" onClick={() => drill(i.secondary!.target, { push: true })}>
            {i.secondary.label}
          </button>
        )}
      </div>
      <InsightTriage ov={ov} insight={i} />
      {i.txnIds && i.txnIds.length > 0 && (
        <>
          <Sub>Transactions behind it</Sub>
          <TxnList ids={i.txnIds} />
        </>
      )}
    </>
  );
}

/** Done with it for now: the same choices as the row's menu, where the finding is read in full. */
function InsightTriage({ ov, insight: i }: { ov: Overview; insight: Insight }) {
  const act = useInsightActions();
  const open = ov.insights.active.some((x) => x.id === i.id);
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {open ? (
        <>
          {i.allow.acknowledge && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => act(i, "acknowledged")}>
              Mark as seen
            </button>
          )}
          {i.allow.snooze && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => act(i, "snoozed", 7)}>
              Snooze 7 days
            </button>
          )}
          {i.allow.dismiss && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => act(i, "dismissed")}>
              Dismiss
            </button>
          )}
        </>
      ) : (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => act(i, null)}>
          Show again
        </button>
      )}
    </div>
  );
}

function MerchantExplain({ ov, merchantKey }: { ov: Overview; merchantKey: string }) {
  const m = ov.spending?.merchants.find((x) => x.key === merchantKey);
  if (!m) return <Head title="Nothing recorded" sub={`No spending at this merchant in ${ov.period.label}.`} />;
  return (
    <>
      <Head title={m.label} figure={<Money value={m.amount} />} sub={`${m.count} ${m.count === 1 ? "purchase" : "purchases"} in ${ov.period.label}.`} />
      {m.baseline !== null && (
        <Rows
          rows={[
            [ov.period.comparison ? `Usual, ${ov.period.comparison.label}` : "Usual", <Money key="b" value={m.baseline} />],
            ["Difference", <Money key="d" value={m.amount - m.baseline} sign="always" />],
          ]}
        />
      )}
      <Sub>Transactions</Sub>
      <TxnList ids={m.txnIds} limit={20} />
    </>
  );
}
