"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { ChevronRight, Inbox, Lock, Pencil, Plus } from "lucide-react";
import type { CashAccount } from "@myfinancespace/core/types";
import { accountActivity, depositStatus, isDeposit } from "@myfinancespace/core/accounts";
import { addDays, addMonths, countLabel, formatDate, formatMonth, relativeDays, weekday } from "@myfinancespace/core/format";
import { editRecord, useLedger, useUI } from "@/components/workspace/state";
import { AddButton } from "@/components/records/AddButton";
import { Money, Pct } from "@/components/ui/money";
import { DateMark, EmptyState, Facts, Metric, MetricStrip, OccurrenceTag, PageHeader, Progress, Section, Tag } from "@/components/ui/primitives";
import { SegmentBar } from "@/components/charts/SegmentBar";
import { TrendChart } from "@/components/charts/TrendChart";
import { TableWrap } from "@/components/ui/table";
import { cx } from "@/components/ui/cx";
import { useWorkspace } from "@/components/workspace/data";
import { MissingRecord } from "@/components/ui/MissingRecord";
import { EmptyPage } from "@/components/ui/EmptyPage";
import { Landmark } from "lucide-react";
import { shareOf } from "@myfinancespace/core/workspace";

/** "2 fixed, 1 recurring" */
function depositMix(deposits: { kind: string }[]) {
  const fixed = deposits.filter((d) => d.kind === "fd").length;
  const recurring = deposits.filter((d) => d.kind === "rd").length;
  return [fixed && `${fixed} fixed`, recurring && `${recurring} recurring`].filter(Boolean).join(", ") || `${deposits.length} held`;
}

const KIND: Record<string, string> = { savings: "Savings", current: "Current", cash: "Cash", wallet: "Wallet", fd: "Fixed deposit", rd: "Recurring deposit" };

export function AccountsView() {
  const ws = useWorkspace();
  if (!ws.cashAccounts.length) {
    return (
      <EmptyPage
        title="Accounts & cash"
        icon={Landmark}
        heading="No accounts yet"
        body="Bank accounts, cash and fixed or recurring deposits appear here with their balances and passbooks."
        action={<AddButton collection="accounts" label="Add an account" primary />}
      />
    );
  }
  return <AccountsViewBody />;
}

function AccountsViewBody() {
  const ws = useWorkspace();
  const { txns } = useLedger();
  const { inspect, inspector } = useUI();
  const nw = ws.netWorthNow(txns);
  const liquid = ws.cashAccounts.filter((a) => a.liquid);
  const deposits = ws.cashAccounts.filter((a) => !a.liquid);
  const cardsOwed = ws.cards.reduce((s, c) => s + ws.cardStatus(c.id, txns).outstanding, 0);
  const selected = inspector?.kind === "account" ? inspector.id : null;
  const balanceOf = (id: string) => ws.accountLedger(id, txns)[0]?.balance ?? ws.cashAccounts.find((a) => a.id === id)!.balance;

  return (
    <div>
      <PageHeader
        title="Accounts & cash"
        meta={`${deposits.length ? "Bank balances, cash and deposits" : "Bank balances and cash"} · as of ${formatDate(ws.today)}`}
        actions={
          <>
            <AddButton collection="accounts" label="Add account" />
            <button type="button" className="btn btn-primary min-h-11 sm:min-h-0" onClick={() => inspect({ kind: "new-transaction", id: "new" })}>
              <Plus size={14} strokeWidth={2.4} aria-hidden /> Add transaction
            </button>
          </>
        }
      />
      <MetricStrip className="mt-4">
        {deposits.length ? (
          <>
            <Metric label="Cash and deposits" value={<Money value={nw.cash} compact="pref" />} sub={<><Pct value={shareOf(nw.cash, nw.netWorth)} /> of net worth</>} />
            <Metric label="Available now" value={<Money value={nw.liquid} compact="pref" />} sub={`${countLabel(liquid.length, "account")}, no lock-in`} />
            <Metric label="In deposits" value={<Money value={nw.deposits} compact="pref" />} sub={depositMix(deposits)} />
          </>
        ) : (
          // With no deposits every rupee here is available, so one figure says it all.
          <Metric label="Cash" value={<Money value={nw.cash} compact="pref" />} sub={<><Pct value={shareOf(nw.cash, nw.netWorth)} /> of net worth · {countLabel(liquid.length, "account")}</>} />
        )}
        <Metric label="Owed on cards" value={<Money value={cardsOwed} compact="pref" />} sub="Paid from these accounts" href="/liabilities" />
      </MetricStrip>

      {liquid.length > 0 && (
        <>
          <Section title="Where your cash sits" meta="available balances" bodyClassName="px-4 pb-5 md:px-6" className="mt-1">
            <SegmentBar
              variant="tall"
              label="Available cash by account"
              segments={liquid.map((a, i) => ({
                key: a.id,
                label: a.kind === "cash" ? "Cash in hand" : a.name,
                value: balanceOf(a.id),
                color: `var(--c${[1, 2, 3, 6, 4][i]})`,
                onClick: () => inspect({ kind: "account", id: a.id }),
              }))}
            />
          </Section>

          <Section title="Savings & cash" meta={countLabel(liquid.length, "account")} className="border-t border-rule" bodyClassName="@container px-4 pb-5 md:px-6">
            <ul className="grid gap-3 @xl:grid-cols-2 @4xl:grid-cols-3">
              {liquid.map((a) => {
                const last = ws.accountLedger(a.id, txns)[0];
                return (
                  <AccountCard key={a.id} account={a} tag={KIND[a.kind]} sub={a.role} selected={selected === a.id}>
                    <Money value={last?.balance ?? a.balance} className="figure mt-3 mb-4 block text-2xl text-ink" />
                    <div className="mt-auto flex items-center justify-between gap-3 border-t border-rule pt-2.5 text-xs text-ink-3">
                      <span className="num">{a.interestRate ? `${a.interestRate}% interest` : "No interest"}</span>
                      <span className="truncate">{last ? `Last entry ${relativeDays(last.txn.date, ws.today)}` : "No entries yet"}</span>
                    </div>
                  </AccountCard>
                );
              })}
            </ul>
          </Section>
        </>
      )}

      {deposits.length > 0 && (
        <Section title="Deposits" meta="locked until maturity" className="border-t border-rule" bodyClassName="@container px-4 md:px-6">
          <ul className="grid gap-3 @xl:grid-cols-2 @4xl:grid-cols-3">
            {deposits.map((a) => {
              const status = depositStatus(a, ws.today);
              const soon = status?.renewalSoon;
              const elapsed = status?.elapsed ?? 0;
              const goal = a.goalId ? ws.getGoal(a.goalId) : undefined;
              return (
                <AccountCard
                  key={a.id}
                  account={a}
                  tag={a.kind === "rd" ? "Recurring" : "Fixed"}
                  selected={selected === a.id}
                  sub={
                    <>
                      {goal ? `For ${goal.name.toLowerCase()}` : a.role}
                      {a.kind === "rd" && ` · ${a.installmentsPaid} of ${a.installmentsTotal} installments`}
                    </>
                  }
                >
                  <div className="mt-3 flex items-end justify-between gap-3">
                    <div className="min-w-0">
                      <div className="label">Value today</div>
                      <Money value={a.balance} className="figure mt-1 block text-2xl text-ink" />
                    </div>
                    <span className="num shrink-0 pb-0.5 text-sm text-ink-2">{a.interestRate}% p.a.</span>
                  </div>
                  <Progress value={elapsed} className="mt-3" />
                  <div className="mt-1.5 mb-4 flex justify-between gap-3 text-xs text-ink-3">
                    <span>
                      Principal <Money value={a.principal!} className="num" />
                    </span>
                    <span>{Math.round(elapsed * 100)}% of term</span>
                  </div>
                  <dl className="mt-auto grid grid-cols-2 gap-3 border-t border-rule pt-2.5">
                    <div className="min-w-0">
                      <dt className="label">Matures</dt>
                      <dd className="mt-0.5 text-sm text-ink">{formatDate(a.maturityDate!, "d MMM yyyy")}</dd>
                      <dd className={cx("text-xs", soon ? "font-semibold text-ink" : "text-ink-3")}>
                        {relativeDays(a.maturityDate!, ws.today)}
                        {soon && " · decide on renewal"}
                      </dd>
                    </div>
                    <div className="min-w-0 text-right">
                      <dt className="label">At maturity</dt>
                      <dd className="mt-0.5">
                        <Money value={a.maturityAmount!} className="num text-sm text-ink" />
                      </dd>
                    </div>
                  </dl>
                </AccountCard>
              );
            })}
          </ul>
          <p className="py-3 text-xs text-ink-3">
            Deposit values include interest accrued to {formatDate(ws.today, "d MMM")}. Breaking a deposit early usually costs 0.5–1% of the rate.
          </p>
        </Section>
      )}
    </div>
  );
}

/**
 * One account as a card. The whole card opens the account in the inspector, like a
 * table row did; the chevron opens its own page (the passbook). On a phone the
 * inspector becomes a bottom sheet and the chevron a pushed screen.
 */
function AccountCard({
  account: a,
  tag,
  sub,
  selected,
  children,
}: {
  account: CashAccount;
  tag: string;
  sub: ReactNode;
  selected: boolean;
  children: ReactNode;
}) {
  const { inspect } = useUI();
  return (
    <li className={cx("relative flex min-w-0 flex-col rounded-md border p-4 transition-colors", selected ? "border-pen bg-pen-wash" : "border-rule bg-paper hover:bg-paper-2")}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-medium text-ink">
            {/* Stretched over the card, so a tap anywhere on it opens the inspector. */}
            <button
              type="button"
              aria-current={selected || undefined}
              onClick={() => inspect({ kind: "account", id: a.id })}
              className="text-left after:absolute after:inset-0 after:rounded-md focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-pen"
            >
              {a.name}
            </button>
            {a.mask && <span className="ml-1 font-normal text-ink-3">••{a.mask}</span>}
          </h3>
          <p className="truncate text-xs text-ink-3">{sub}</p>
        </div>
        <Tag className="mt-0.5">{tag}</Tag>
        <Link
          href={`/accounts/${a.id}`}
          className="btn btn-ghost btn-sm btn-icon relative -mt-1 -mr-2 min-h-11 min-w-11 sm:min-h-0 sm:min-w-0"
          aria-label={`Open ${a.name}`}
        >
          <ChevronRight size={16} aria-hidden />
        </Link>
      </div>
      {children}
    </li>
  );
}

/* ───────────── One account: the passbook ───────────── */

export function AccountDetail({ id }: { id: string }) {
  const ws = useWorkspace();
  return ws.getAccount(id) ? <AccountDetailBody id={id} /> : <MissingRecord what="account" />;
}

function AccountDetailBody({ id }: { id: string }) {
  const ws = useWorkspace();
  const { txns } = useLedger();
  const { inspect, inspector } = useUI();
  const [range, setRange] = useState<"30" | "90" | "all">("90");
  const [q, setQ] = useState("");
  const a = ws.cashAccounts.find((x) => x.id === id)!;
  const deposit = isDeposit(a);
  const ledger = ws.accountLedger(id, txns);
  const balance = deposit ? a.balance : (ledger[0]?.balance ?? a.balance);
  const since = range === "all" ? "0000" : addDays(ws.today, -Number(range) + 1);
  const rows = ledger.filter((r) => r.txn.date >= since && (!q || r.txn.description.toLowerCase().includes(q.toLowerCase())));
  const last30 = accountActivity(ledger, ws.today);
  const selected = inspector?.kind === "transaction" ? inspector.id : null;

  // End-of-week balances for the trend
  const trend: { label: string; title: string; value: number }[] = [];
  if (!deposit && ledger.length) {
    const asc = [...ledger].reverse();
    const opening = asc[0].balance - asc[0].amount;
    // First week ending (Sunday) on or after the ledger starts
    let cursor = addDays(ws.ledgerStart, (7 - weekday(ws.ledgerStart)) % 7);
    let i = 0;
    let bal = opening;
    while (cursor <= ws.today) {
      while (i < asc.length && asc[i].txn.date <= cursor) bal = asc[i++].balance;
      trend.push({ label: formatDate(cursor, "MMM"), title: `Week ending ${formatDate(cursor, "d MMM")}`, value: bal });
      cursor = addDays(cursor, 7);
    }
    trend.push({ label: "Now", title: formatDate(ws.today, "d MMM yyyy"), value: balance });
  }

  return (
    <div>
      <PageHeader
        title={
          <span>
            {a.name}
            {a.mask && <span className="ml-2 text-base font-normal text-ink-3">••{a.mask}</span>}
          </span>
        }
        meta={[a.institution, KIND[a.kind], a.role].filter(Boolean).join(" · ")}
        actions={
          <>
            <Link href="/accounts" className="btn">
              All accounts
            </Link>
            <button type="button" className="btn" onClick={() => inspect(editRecord("accounts", id))}>
              <Pencil size={14} aria-hidden /> Edit
            </button>
            {!deposit && (
              <Link href={`/transactions?account=${id}&period=all`} className="btn">
                Open in ledger
              </Link>
            )}
            {!deposit && (
              <button type="button" className="btn btn-primary" onClick={() => inspect({ kind: "new-transaction", id: "new", preset: { accountId: id } })}>
                <Plus size={14} strokeWidth={2.4} aria-hidden /> Add
              </button>
            )}
          </>
        }
      />

      {deposit ? (
        <DepositDetail id={id} />
      ) : (
        <>
          <MetricStrip className="mt-4">
            <Metric label="Balance" value={<Money value={balance} />} sub={`as of ${formatDate(ws.today, "d MMM")}`} size="lg" />
            <Metric label="In, last 30 days" value={<Money value={last30.moneyIn} sign="always" tone="flow" />} sub={countLabel(last30.credits, "credit")} />
            <Metric label="Out, last 30 days" value={<Money value={last30.moneyOut} />} sub={countLabel(last30.debits, "debit")} />
            <Metric label="Interest" value={a.interestRate ? `${a.interestRate}%` : "None"} sub={a.interestRate ? "per year, credited quarterly" : "Cash earns nothing"} />
          </MetricStrip>
          {trend.length > 2 && (
            <Section title="Balance" meta="end of each week since May" bodyClassName="px-4 pb-4 md:px-6">
              <TrendChart points={trend} height={120} label={`${a.name} balance by week`} xEvery={4} color="var(--pen)" />
            </Section>
          )}
          <Section
            title="Passbook"
            meta={`${rows.length} entries`}
            className="border-t border-rule"
            actions={
              <>
                <input className="input h-[26px] w-44 text-xs" placeholder="Search entries" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search passbook" />
                <div className="seg" role="group" aria-label="Period">
                  {(["30", "90", "all"] as const).map((r) => (
                    <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}>
                      {r === "all" ? "Since May" : `${r} days`}
                    </button>
                  ))}
                </div>
              </>
            }
          >
            {rows.length ? (
              <TableWrap>
                <table className="tbl min-w-[720px]">
                  <thead>
                    <tr>
                      <th className="w-[88px]">Date</th>
                      <th>Particulars</th>
                      <th className="w-[160px]">Category</th>
                      <th className="r w-[120px]">Withdrawal</th>
                      <th className="r w-[120px]">Deposit</th>
                      <th className="r w-[130px]">Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.txn.id} data-clickable="true" aria-selected={selected === r.txn.id} onClick={() => inspect({ kind: "transaction", id: r.txn.id })}>
                        <td>
                          <DateMark date={r.txn.date} />
                        </td>
                        <td className="max-w-0">
                          <span className={cx("block truncate", r.txn.source === "manual" ? "text-pen" : "text-ink")}>{r.txn.description}</span>
                          <span className="block truncate text-xs text-ink-3">{r.txn.method}</span>
                        </td>
                        <td className="truncate text-ink-2">{ws.getCategory(r.txn.categoryId).name}</td>
                        <td className="r num">{r.amount < 0 ? <Money value={-r.amount} /> : ""}</td>
                        <td className="r num">{r.amount > 0 ? <Money value={r.amount} className="text-green" /> : ""}</td>
                        <td className="r num font-medium">
                          <Money value={r.balance} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            ) : (
              <EmptyState icon={Inbox} title="No entries in this period" body="Try a longer period or clear the search." />
            )}
          </Section>
        </>
      )}
    </div>
  );
}

function DepositDetail({ id }: { id: string }) {
  const ws = useWorkspace();
  const a = ws.cashAccounts.find((x) => x.id === id)!;
  const goal = a.goalId ? ws.getGoal(a.goalId) : undefined;
  const isRd = a.kind === "rd";
  const termMonths = isRd ? a.installmentsTotal! : 12;
  const installments = isRd
    ? Array.from({ length: a.installmentsTotal! }, (_, i) => {
        const date = addMonths(a.openedOn, i, 3);
        return { n: i + 1, date, paid: i < a.installmentsPaid! };
      })
    : [];
  const { elapsed, interestSoFar, interestAtMaturity } = depositStatus(a, ws.today)!;
  return (
    <>
      <MetricStrip className="mt-4">
        <Metric label="Value today" value={<Money value={a.balance} />} sub="Principal plus accrued interest" size="lg" />
        <Metric label="At maturity" value={<Money value={a.maturityAmount!} />} sub={formatDate(a.maturityDate!)} />
        <Metric label="Rate" value={`${a.interestRate}%`} sub={isRd ? "Compounded quarterly" : "Cumulative, paid at maturity"} />
        <Metric label="Matures" value={relativeDays(a.maturityDate!, ws.today)} sub={`${termMonths}-month term`} />
      </MetricStrip>
      <div className="grid gap-px border-b border-rule bg-rule @container lg:grid-cols-2 [&>*]:bg-paper">
        <Section title="Term" bodyClassName="px-4 pb-5 md:px-6">
          <Progress value={elapsed} />
          <div className="mt-1.5 flex justify-between text-xs text-ink-3">
            <span>Opened {formatDate(a.openedOn)}</span>
            <span>{Math.round(elapsed * 100)}% of the term</span>
          </div>
          <Facts
            className="mt-4"
            items={[
              ["Principal", <Money key="p" value={a.principal!} />],
              ["Interest earned so far", <Money key="i" value={interestSoFar} />],
              ["Interest at maturity", <Money key="m" value={interestAtMaturity} />],
              ["Earmarked for", goal ? goal.name : "Nothing yet"],
            ]}
          />
          <p className="mt-4 flex items-start gap-1.5 text-xs text-ink-3">
            <Lock size={12} className="mt-0.5 shrink-0" aria-hidden />
            Locked until {formatDate(a.maturityDate!)}. On maturity the money returns to {a.institution} savings unless you renew it.
          </p>
        </Section>
        {isRd ? (
          <Section title="Installments" meta={`₹${a.installment!.toLocaleString("en-IN")} on the 3rd of every month`} bodyClassName="px-4 pb-4 md:px-6">
            <ol className="grid grid-cols-2 gap-x-6 sm:grid-cols-3">
              {installments.map((r) => (
                <li key={r.n} className="flex items-center justify-between border-b border-rule py-1.5 text-sm">
                  <span className="flex items-baseline gap-2">
                    <span className="num w-5 text-xs text-ink-3">{r.n}</span>
                    <span className={cx(r.paid ? "text-ink-3" : "text-ink")}>{formatMonth(r.date.slice(0, 7), "MMM yy")}</span>
                  </span>
                  {r.paid ? <OccurrenceTag status="paid" /> : <span className="text-xs text-ink-3">{r.n === a.installmentsPaid! + 1 ? "next" : ""}</span>}
                </li>
              ))}
            </ol>
          </Section>
        ) : (
          <Section title="What happens at maturity" bodyClassName="px-4 pb-5 text-sm text-ink-2 md:px-6">
            <p>
              <Money value={a.maturityAmount!} className="font-semibold text-ink" /> will be credited to your {a.institution} savings account on {formatDate(a.maturityDate!)}.
            </p>
            <p className="mt-2">
              {goal
                ? `It is part of ${goal.name.toLowerCase()}, so renewing it keeps that goal funded.`
                : "It is not earmarked for any goal."}
            </p>
          </Section>
        )}
      </div>
    </>
  );
}
