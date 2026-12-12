"use client";

import Link from "next/link";
import { Check } from "lucide-react";
import type { NotableTxn, Overview } from "@myfinancespace/core/overview";
import { formatDate } from "@myfinancespace/core/format";
import { Money } from "@/components/ui/money";
import { DateMark, Progress, Section, Tag } from "@/components/ui/primitives";
import { cx } from "@/components/ui/cx";
import { useWorkspace } from "@/components/workspace/data";
import { useLedger, useUI } from "@/components/workspace/state";
import { useDrill } from "./useOverview";

const pct = (v: number) => `${Math.round(v * 100)}%`;

/* ───────────── Debt ───────────── */

export function DebtPanel({ ov, className }: { ov: Overview; className?: string }) {
  const ws = useWorkspace();
  const { txns } = useLedger();
  const { inspect } = useUI();
  const d = ov.debt;
  const nextLoan = d.nextClosing ? ws.getLoan(d.nextClosing.loanId) : undefined;
  return (
    <Section
      id="debt"
      className={className}
      title="Debt"
      actions={
        <Link href="/liabilities" className="text-xs font-medium text-pen hover:underline">
          Liabilities
        </Link>
      }
      bodyClassName="px-4 pb-4 md:px-5"
    >
      <Money value={d.total} compact="pref" className="figure block text-[28px] text-ink" />
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <div>
          <dt className="label">EMIs a month</dt>
          <dd className="num text-ink">
            <Money value={d.emiPerMonth} />
            {d.serviceRatio !== null && <span className={cx("ml-1 text-xs", d.serviceRatio >= 0.4 ? "font-semibold text-red" : "text-ink-3")}>{`${pct(d.serviceRatio)} of income`}</span>}
          </dd>
        </div>
        <div>
          <dt className="label">Interest, next 12 months</dt>
          <dd className="num text-ink">
            <Money value={d.interestNext12} compact />
          </dd>
        </div>
        {d.utilisation !== null && (
          <div>
            <dt className="label">Cards used</dt>
            <dd className={cx("num", d.utilisation > 0.3 ? "text-amber" : "text-ink")}>{pct(d.utilisation)} of limits</dd>
          </div>
        )}
        {d.creditAvailable > 0 && (
          <div>
            <dt className="label">Card credit left</dt>
            <dd className="num text-ink">
              <Money value={d.creditAvailable} compact /> <span className="text-xs text-ink-3">not money you have</span>
            </dd>
          </div>
        )}
      </dl>
      <ul className="mt-3 space-y-2.5 border-t border-rule pt-3">
        {ws.loans.map((l) => {
          const s = ws.loanStatus(l.id);
          return (
            <li key={l.id}>
              <button type="button" onClick={() => inspect({ kind: "loan", id: l.id })} className="group block w-full text-left">
                <span className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate text-ink group-hover:text-pen">{l.name}</span>
                  <Money value={s.outstanding} compact="pref" className="num font-semibold" />
                </span>
                <Progress value={s.progress} className="mt-1" height={4} />
                <span className="mt-0.5 flex justify-between text-xs text-ink-3">
                  <span>{`${pct(s.progress)} repaid`}</span>
                  {s.next && <span>{`EMI ${formatDate(s.next.date, "d MMM")}`}</span>}
                </span>
              </button>
            </li>
          );
        })}
        {ws.cards.map((c) => {
          const s = ws.cardStatus(c.id, txns);
          return (
            <li key={c.id}>
              <button type="button" onClick={() => inspect({ kind: "card", id: c.id })} className="group flex w-full items-baseline justify-between gap-2 text-left text-sm">
                <span className="truncate text-ink group-hover:text-pen">{c.name}</span>
                <span className="text-xs text-ink-3">
                  {`${pct(s.utilization)} used · `}
                  <Money value={s.outstanding} className="num text-sm font-semibold text-ink" />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {nextLoan && d.nextClosing && <p className="mt-2 text-xs text-ink-3">{`${nextLoan.name} is paid off in ${formatDate(d.nextClosing.date, "MMM yyyy")}, freeing its EMI.`}</p>}
    </Section>
  );
}

/* ───────────── Goals ───────────── */

export function GoalsPanel({ ov, className }: { ov: Overview; className?: string }) {
  const ws = useWorkspace();
  const { inspect } = useUI();
  const flagged = new Set(ov.insights.all.filter((i) => i.question === "progress").flatMap((i) => i.refs.filter((r) => r.kind === "goal").map((r) => r.id)));
  const goals = [...ws.goals].sort((a, b) => Number(flagged.has(b.id)) - Number(flagged.has(a.id)) || (a.targetDate < b.targetDate ? -1 : 1));
  return (
    <Section
      id="goals"
      className={className}
      title="Goals"
      meta={flagged.size ? `${flagged.size} need more each month` : undefined}
      actions={
        <Link href="/goals" className="text-xs font-medium text-pen hover:underline">
          All goals
        </Link>
      }
      bodyClassName="px-4 pb-4 md:px-5"
    >
      <ul className="space-y-2.5">
        {goals.map((g) => {
          const p = ws.goalProgress(g.id);
          const behind = flagged.has(g.id);
          return (
            <li key={g.id}>
              <button type="button" onClick={() => inspect({ kind: "goal", id: g.id })} className="group block w-full text-left">
                <span className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate text-ink group-hover:text-pen">{g.name}</span>
                  <span className="num shrink-0 text-xs text-ink-3">
                    <Money value={p.saved} compact className="text-sm font-semibold text-ink" /> / <Money value={g.target} compact />
                  </span>
                </span>
                <Progress value={p.ratio} tone={behind ? "amber" : "ink"} className="mt-1" height={4} />
                <span className="mt-0.5 flex items-center justify-between text-xs text-ink-3">
                  <span>{`${pct(p.ratio)} · by ${formatDate(g.targetDate, "MMM yyyy")}`}</span>
                  {behind && <span className="text-amber">Behind</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

/* ───────────── Notable activity ───────────── */

const REASON: Record<NotableTxn["reason"], { label: string; tone: "neutral" | "green" | "amber" }> = {
  income: { label: "Income", tone: "green" },
  large: { label: "Unusually large", tone: "amber" },
  refund: { label: "Refund", tone: "green" },
  pending: { label: "Pending", tone: "neutral" },
  "new-merchant": { label: "New merchant", tone: "neutral" },
};

export function ActivityPanel({ ov, className }: { ov: Overview; className?: string }) {
  const ws = useWorkspace();
  const { txns } = useLedger();
  const { inspect } = useUI();
  const byId = new Map(txns.map((t) => [t.id, t]));
  const rows = ov.notable.map((n) => ({ n, t: byId.get(n.id) })).filter((r) => r.t);
  return (
    <Section
      id="activity"
      className={className}
      title="Worth a look"
      meta="last 3 weeks of records"
      actions={
        <Link href="/transactions?period=all" className="text-xs font-medium text-pen hover:underline">
          All transactions
        </Link>
      }
      bodyClassName="pb-2"
    >
      {rows.length ? (
        <ul>
          {rows.map(({ n, t }) => (
            <li key={n.id}>
              <button type="button" onClick={() => inspect({ kind: "transaction", id: t!.id })} className="flex w-full items-center gap-3 border-t border-rule px-4 py-1.5 text-left first:border-t-0 hover:bg-paper-2 md:px-5">
                <DateMark date={t!.date} className="w-[50px] shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-ink">{t!.description}</span>
                  <span className="flex items-center gap-1.5 text-xs text-ink-3">
                    <Tag tone={REASON[n.reason].tone}>{REASON[n.reason].label}</Tag>
                    <span className="truncate">{ws.ledgerAccountShort(t!.accountId)}</span>
                  </span>
                </span>
                <Money value={t!.amount} tone="flow" className="num text-sm" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-4 pb-3 text-sm text-ink-3 md:px-5">Nothing out of the ordinary in recent records.</p>
      )}
    </Section>
  );
}

/* ───────────── Setup ───────────── */

export function SetupPanel({ ov, className }: { ov: Overview; className?: string }) {
  const drill = useDrill();
  const done = ov.setup.filter((s) => s.done).length;
  return (
    <Section id="setup" className={className} title="Getting started" meta={`${done} of ${ov.setup.length} done`} bodyClassName="px-4 pb-4 md:px-5">
      <p className="mb-3 max-w-[70ch] text-sm text-ink-3">Each step makes the figures above more complete. Nothing is estimated for what isn&rsquo;t recorded.</p>
      <ol className="grid gap-px bg-rule @3xl:grid-cols-2 @6xl:grid-cols-3 [&>*]:bg-paper">
        {ov.setup.map((s) => (
          <li key={s.id} className="flex gap-3 py-2.5 pr-3">
            <span className={cx("mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border", s.done ? "border-green bg-green-wash text-green" : "border-rule-2 text-ink-3")} aria-hidden>
              {s.done && <Check size={12} strokeWidth={3} />}
            </span>
            <span className="min-w-0">
              <span className={cx("block text-sm", s.done ? "text-ink-3 line-through" : "font-semibold text-ink")}>{s.label}</span>
              {!s.done && (
                <>
                  <span className="block text-xs text-ink-3">{s.why}</span>
                  <button type="button" className="mt-1 text-xs font-semibold text-pen hover:underline" onClick={() => drill(s.action)}>
                    Start
                  </button>
                </>
              )}
            </span>
          </li>
        ))}
      </ol>
    </Section>
  );
}
