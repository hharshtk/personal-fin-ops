"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight } from "lucide-react";
import type { Overview } from "@myfinancespace/core/overview";
import type { Obligation } from "@myfinancespace/core/outlook";
import { formatDate } from "@myfinancespace/core/format";
import { Money } from "@/components/ui/money";
import { DateMark, OccurrenceTag, Section, Tag } from "@/components/ui/primitives";
import { cx } from "@/components/ui/cx";
import { ProjectionChart } from "@/components/charts/ProjectionChart";
import { useWorkspace } from "@/components/workspace/data";
import { useUI } from "@/components/workspace/state";
import { usePayOccurrence } from "@/components/workspace/actions";

const day = (iso: string) => formatDate(iso, "d MMM").replace(/^0/, "");

/** What is likely next: spendable cash over 30 days, and the bills and income that move it. */
export function OutlookPanel({ ov, className }: { ov: Overview; className?: string }) {
  const { inspect } = useUI();
  const p = ov.projection;
  const s = ov.schedule;
  return (
    <Section
      id="outlook"
      className={className}
      title="Next 30 days"
      meta={`${p.confidence} confidence`}
      actions={
        <button type="button" className="text-xs font-medium text-pen hover:underline" onClick={() => inspect({ kind: "explain", id: "outlook" })}>
          Assumptions
        </button>
      }
      bodyClassName="px-4 pb-4 md:px-5"
    >
      {ov.pools.spendableIds.length === 0 ? (
        <p className="text-sm text-ink-3">Add a savings or current account to see how cash moves over the coming weeks.</p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 @xl:grid-cols-4">
            <Stat label="Spendable now" value={<Money value={p.opening} compact="pref" />} />
            <Stat
              label={`At month end, ${day(p.monthEnd)}`}
              value={<Money value={p.atMonthEnd.expected} compact="pref" />}
              sub={
                <>
                  <Money value={p.atMonthEnd.low} compact /> to <Money value={p.atMonthEnd.high} compact />
                </>
              }
            />
            <Stat
              label={`Lowest, ${day(p.lowest.date)}`}
              value={<Money value={p.lowest.value} compact="pref" className={p.lowest.value < 0 ? "text-red" : undefined} />}
              sub="at a cautious pace"
            />
            <Stat
              label="Bills covered"
              value={s.coverage === null ? "—" : `${s.coverage >= 10 ? "10+" : s.coverage.toFixed(1)}×`}
              sub={
                <>
                  <Money value={s.cashOut} compact /> due from cash
                </>
              }
            />
          </dl>
          {p.shortfall && (
            <p className="mt-3 rounded-[3px] bg-red-wash px-3 py-2 text-sm text-red">
              At a cautious pace, spendable cash runs <Money value={p.shortfall.amount} className="font-semibold" /> short on {day(p.shortfall.date)}.
            </p>
          )}
          <ProjectionChart projection={p} className="mt-4" />
        </>
      )}
      <Obligations ov={ov} />
    </Section>
  );
}

function Stat({ label, value, sub }: { label: React.ReactNode; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="label truncate">{label}</dt>
      <dd className="figure mt-0.5 text-xl text-ink">{value}</dd>
      {sub && <dd className="num text-xs text-ink-3">{sub}</dd>}
    </div>
  );
}

/** The calendar, compressed: overdue, this week, later this month, and income on its way. */
function Obligations({ ov }: { ov: Overview }) {
  const [later, setLater] = useState(false);
  const s = ov.schedule;
  const items = s.items;
  const overdue = items.filter((o) => o.status === "overdue");
  const unconfirmed = items.filter((o) => o.status === "unconfirmed");
  const week = items.filter((o) => o.status !== "overdue" && o.status !== "unconfirmed" && o.days >= 0 && o.days <= 7);
  const rest = items.filter((o) => o.status !== "overdue" && o.status !== "unconfirmed" && o.days > 7);
  const income = s.flows.filter((f) => f.kind === "income");
  const { inspect } = useUI();

  return (
    <div className="mt-4 border-t border-rule pt-3">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-sm font-semibold text-ink">Bills and income</h3>
        <span className="num text-xs text-ink-3">
          <Money value={s.cashOut} compact /> from cash · <Money value={s.onCards} compact /> on cards
          {s.incomeIn > 0 && (
            <>
              {" "}
              · <Money value={s.incomeIn} compact className="text-green" /> in
            </>
          )}
        </span>
      </div>
      {!items.length && !income.length && <p className="py-2 text-sm text-ink-3">No bills or income expected in the next 30 days.</p>}
      {overdue.length > 0 && <Group title="Overdue" tone="due" items={overdue} />}
      {unconfirmed.length > 0 && (
        <button
          type="button"
          onClick={() => inspect({ kind: "explain", id: "obligations" })}
          className="mt-2 flex w-full items-baseline justify-between gap-3 rounded-[3px] bg-paper-2 px-2.5 py-1.5 text-left text-xs text-ink-2 hover:bg-paper-3"
        >
          <span>
            {`${unconfirmed.length} autopay ${unconfirmed.length === 1 ? "debit is" : "debits are"} past date with nothing recorded`}
          </span>
          <Money value={unconfirmed.reduce((a, o) => a + o.amount, 0)} compact className="num font-semibold text-ink" />
        </button>
      )}
      {week.length > 0 && <Group title="Next 7 days" items={week} limit={5} />}
      {rest.length > 0 && (
        <div className="mt-2">
          <button type="button" className="flex w-full items-baseline justify-between gap-3 py-1 text-left" onClick={() => setLater((v) => !v)} aria-expanded={later}>
            <span className="label">{`Later, to ${day(ov.projection.to)} · ${rest.length}`}</span>
            <span className="num text-xs text-ink-2">
              <Money value={rest.reduce((a, o) => a + o.amount, 0)} compact /> <span className="text-pen">{later ? "Hide" : "Show"}</span>
            </span>
          </button>
          {later && <List items={rest} />}
        </div>
      )}
      {income.length > 0 && (
        <div className="mt-2">
          <div className="label py-1">Income</div>
          <ul>
            {income.map((f) => (
              <li key={f.key + f.date} className="flex items-center gap-3 border-b border-rule py-1.5 last:border-b-0">
                <DateMark date={f.date} tone="muted" className="w-[50px] shrink-0" />
                <span className="min-w-0 flex-1 truncate text-sm text-ink">{f.label}</span>
                {f.state === "missing" ? <Tag tone="amber">Not recorded</Tag> : <Tag>Expected</Tag>}
                <Money value={f.amount} sign="always" tone="flow" className="num w-20 text-right text-sm" />
              </li>
            ))}
          </ul>
        </div>
      )}
      <Link href="/calendar" className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-pen hover:underline">
        Open the calendar <ArrowRight size={13} aria-hidden />
      </Link>
    </div>
  );
}

/** A group of bills; past `limit`, the rest wait behind a toggle so the panel stays short. */
function Group({ title, items, tone, limit }: { title: string; items: Obligation[]; tone?: "due"; limit?: number }) {
  const [all, setAll] = useState(false);
  const extra = limit && items.length > limit + 1 ? items.length - limit : 0;
  return (
    <div className="mt-2">
      <div className={cx("label flex justify-between py-1", tone === "due" && "text-red")}>
        <span>{`${title} · ${items.length}`}</span>
        <Money value={items.reduce((a, o) => a + o.amount, 0)} compact className="num" />
      </div>
      <List items={extra && !all ? items.slice(0, limit) : items} />
      {extra > 0 && (
        <button type="button" className="mt-1 text-xs font-semibold text-pen hover:underline" onClick={() => setAll((v) => !v)} aria-expanded={all}>
          {all ? "Show fewer" : `${extra} more`}
        </button>
      )}
    </div>
  );
}

function List({ items }: { items: Obligation[] }) {
  const ws = useWorkspace();
  const { inspect } = useUI();
  const pay = usePayOccurrence();
  return (
    <ul>
      {items.map((o) => {
        const occ = ws.occurrences.find((x) => x.id === o.occurrenceId);
        const payable = o.status === "overdue" || o.status === "due";
        return (
          <li key={o.occurrenceId} className="flex items-center gap-3 border-b border-rule py-1.5 last:border-b-0">
            <DateMark date={o.date} tone={o.status === "overdue" ? "due" : "default"} className="w-[50px] shrink-0" />
            <button type="button" onClick={() => inspect({ kind: "commitment", id: o.occurrenceId })} className="min-w-0 flex-1 text-left">
              <span className="block truncate text-sm text-ink hover:text-pen hover:underline">{o.name}</span>
              <span className="block truncate text-xs text-ink-3">
                {o.payFrom === "card" ? `On ${ws.ledgerAccountShort(o.payFromId)}` : ws.ledgerAccountShort(o.payFromId)}
                {o.certainty === "estimated" ? " · estimate" : ""}
              </span>
            </button>
            <Money value={o.amount} className="num text-sm" />
            <span className="w-[74px] shrink-0 text-right">
              {payable && occ ? (
                <button type="button" className="btn btn-sm h-6 px-2" onClick={() => pay(occ)} title={`Mark ${o.name} as paid`}>
                  Mark paid
                </button>
              ) : (
                <OccurrenceTag status={o.status === "unconfirmed" ? "scheduled" : o.status} autopay={o.autopay} />
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
