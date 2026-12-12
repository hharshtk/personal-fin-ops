"use client";

import { Fragment, useState } from "react";
import { BarChart3, ChevronDown, ChevronRight, Table2 } from "lucide-react";
import type { EntityRef } from "@myfinancespace/core/types";
import { formatDate, formatMonth, monthSpanLabel } from "@myfinancespace/core/format";
import { useLedger, useUI } from "@/components/workspace/state";
import { AddButton } from "@/components/records/AddButton";
import { Delta, Money, Pct } from "@/components/ui/money";
import { Metric, MetricStrip, PageHeader, Section, Tag } from "@/components/ui/primitives";
import { TrendChart } from "@/components/charts/TrendChart";
import { Columns } from "@/components/charts/Columns";
import { SegmentBar } from "@/components/charts/SegmentBar";
import { TableWrap } from "@/components/ui/table";
import { useWorkspace } from "@/components/workspace/data";
import { EmptyPage } from "@/components/ui/EmptyPage";
import { Scale } from "lucide-react";
import { percentChange, shareOf } from "@myfinancespace/core/workspace";
import { COMPONENT_LABELS } from "@myfinancespace/core/wealth";
import { useOverview } from "@/components/overview/useOverview";
import { Drivers } from "@/components/overview/WealthPanel";

type Liquidity = "Available now" | "Days to sell" | "Locked" | "Illiquid";
interface Line {
  key: string;
  label: string;
  value: number;
  /** previous month-end, only where the history records this group */
  prev?: number;
  liquidity?: Liquidity;
  items: { ref: EntityRef; label: string; value: number }[];
}

export function NetWorthView() {
  const ws = useWorkspace();
  if (ws.isEmpty) {
    return (
      <EmptyPage
        title="Net worth"
        icon={Scale}
        heading="Nothing to add up yet"
        body="Net worth is what your accounts, investments and property are worth, less what you owe on loans and cards. It appears once those are in your workspace."
        action={
          <>
            <AddButton collection="accounts" label="Add an account" primary />
            <AddButton collection="holdings" label="Add an investment" />
            <AddButton collection="assets" label="Add property, vehicle or gold" />
            <AddButton collection="loans" label="Add a loan" />
          </>
        }
      />
    );
  }
  return <NetWorthViewBody />;
}

function NetWorthViewBody() {
  const ws = useWorkspace();
  const { txns } = useLedger();
  const { inspect } = useUI();
  const [open, setOpen] = useState<Set<string>>(() => new Set(["investments"]));
  const [asTable, setAsTable] = useState(false);
  const nw = ws.netWorthNow(txns);
  const hist = ws.netWorthHistory(txns);
  // Last month-end, and a year back. With less history, the earliest month on record.
  const prev = hist[hist.length - 2] ?? hist[hist.length - 1];
  const yearAgo = hist[hist.length - 13] ?? hist[0];
  const toggle = (k: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  const assets: Line[] = [
    {
      key: "liquid",
      label: "Bank balances & cash",
      value: nw.liquid,
      liquidity: "Available now",
      items: ws.cashAccounts.filter((a) => a.liquid).map((a) => ({ ref: { kind: "account", id: a.id }, label: ws.ledgerAccountName(a.id), value: ws.accountBalance(a.id, txns) })),
    },
    {
      key: "deposits",
      label: "Fixed & recurring deposits",
      value: nw.deposits,
      liquidity: "Days to sell",
      items: ws.cashAccounts.filter((a) => !a.liquid).map((a) => ({ ref: { kind: "account", id: a.id }, label: ws.ledgerAccountName(a.id), value: a.balance })),
    },
    {
      key: "investments",
      label: "Investments",
      value: nw.investments,
      prev: prev.investments,
      liquidity: "Days to sell",
      items: ws.holdings.filter((h) => h.assetClass !== "retirement")
        .sort((a, b) => b.current - a.current)
        .map((h) => ({ ref: { kind: "holding", id: h.id }, label: h.name, value: h.current })),
    },
    {
      key: "retirement",
      label: "Retirement savings",
      value: nw.retirement,
      prev: prev.retirement,
      liquidity: "Locked",
      items: ws.holdings.filter((h) => h.assetClass === "retirement").map((h) => ({ ref: { kind: "holding", id: h.id }, label: `${h.name} · ${h.platform}`, value: h.current })),
    },
    {
      key: "realEstate",
      label: "Real estate",
      value: nw.realEstate,
      prev: prev.realEstate,
      liquidity: "Illiquid",
      items: ws.assets.filter((a) => a.kind === "real_estate").map((a) => ({ ref: { kind: "asset", id: a.id }, label: a.name, value: a.currentValue })),
    },
    {
      key: "vehicles",
      label: "Vehicles",
      value: nw.vehicles,
      prev: prev.vehicles,
      liquidity: "Illiquid",
      items: ws.assets.filter((a) => a.kind === "vehicle").map((a) => ({ ref: { kind: "asset", id: a.id }, label: a.name, value: a.currentValue })),
    },
    {
      key: "gold",
      label: "Physical gold",
      value: nw.gold,
      prev: prev.gold,
      liquidity: "Illiquid",
      items: ws.assets.filter((a) => a.kind === "gold").map((a) => ({ ref: { kind: "asset", id: a.id }, label: a.name, value: a.currentValue })),
    },
  ];
  const liabilities: Line[] = [
    {
      key: "loans",
      label: "Loans",
      value: nw.loans,
      items: ws.loans.map((l) => ({ ref: { kind: "loan", id: l.id }, label: `${l.name} · ${l.lender}`, value: ws.loanStatus(l.id).outstanding })),
    },
    {
      key: "cards",
      label: "Credit cards",
      value: nw.cards,
      items: ws.cards.map((c) => ({ ref: { kind: "card", id: c.id }, label: ws.ledgerAccountName(c.id), value: ws.cardStatus(c.id, txns).outstanding })),
    },
  ];

  const ladder: { key: Liquidity; color: string }[] = [
    { key: "Available now", color: "var(--c1)" },
    { key: "Days to sell", color: "var(--c3)" },
    { key: "Locked", color: "var(--c5)" },
    { key: "Illiquid", color: "var(--c4)" },
  ];

  const renderGroup = (lines: Line[], kind: "asset" | "liability") =>
    lines.map((l) => {
      const isOpen = open.has(l.key);
      const total = kind === "asset" ? nw.assets : nw.liabilities;
      return (
        <Fragment key={l.key}>
          <tr data-clickable="true" onClick={() => toggle(l.key)} aria-expanded={isOpen}>
            <td>
              <button type="button" className="flex items-center gap-1.5 font-medium text-ink" aria-label={`${isOpen ? "Collapse" : "Expand"} ${l.label}`} onClick={(e) => (e.stopPropagation(), toggle(l.key))}>
                {isOpen ? <ChevronDown size={14} className="text-ink-3" aria-hidden /> : <ChevronRight size={14} className="text-ink-3" aria-hidden />}
                {l.label}
                <span className="text-xs font-normal text-ink-3">{l.items.length}</span>
              </button>
            </td>
            <td className="hidden sm:table-cell">
              {l.liquidity && <Tag tone={l.liquidity === "Available now" ? "green" : l.liquidity === "Illiquid" ? "neutral" : l.liquidity === "Locked" ? "neutral" : "pen"}>{l.liquidity}</Tag>}
            </td>
            <td className="r num text-ink-3">
              <Pct value={shareOf(l.value, total)} />
            </td>
            <td className="r num hidden md:table-cell">
              {l.prev !== undefined ? <Delta value={l.value - l.prev} compact invert={kind === "liability"} className="justify-end text-xs" /> : <span className="text-xs text-ink-3">—</span>}
            </td>
            <td className="r num font-semibold">
              <Money value={kind === "liability" ? -l.value : l.value} />
            </td>
          </tr>
          {isOpen &&
            l.items.map((it) => (
              <tr key={it.ref.id} data-clickable="true" className="bg-paper-2/50" onClick={() => inspect(it.ref)}>
                <td className="pl-10!">
                  <span className="text-ink-2 hover:text-pen">{it.label}</span>
                </td>
                <td className="hidden sm:table-cell" />
                <td className="r num text-xs text-ink-3">
                  <Pct value={shareOf(it.value, total)} />
                </td>
                <td className="hidden md:table-cell" />
                <td className="r num text-ink-2">
                  <Money value={kind === "liability" ? -it.value : it.value} />
                </td>
              </tr>
            ))}
        </Fragment>
      );
    });

  return (
    <div>
      <PageHeader
        title="Net worth"
        meta={`What you own minus what you owe · as of ${formatDate(ws.today)}`}
        actions={<AddButton collection="assets" label="Add property, vehicle or gold" primary />}
      />
      <MetricStrip className="mt-4">
        <Metric label="Net worth" value={<Money value={nw.netWorth} compact="pref" />} sub={<Delta value={nw.netWorth - prev.netWorth} pct={percentChange(nw.netWorth, prev.netWorth)} />} size="lg" />
        <Metric label="Total assets" value={<Money value={nw.assets} compact="pref" />} sub={`${ws.cashAccounts.length + ws.holdings.length + ws.assets.length} items`} />
        <Metric label="Total liabilities" value={<Money value={nw.liabilities} compact="pref" />} sub={`${ws.loans.length} loans, ${ws.cards.length} cards`} href="/liabilities" />
        <Metric
          label={hist.length > 12 ? "Change in 12 months" : `Change since ${formatMonth(yearAgo.month, "MMM yyyy")}`}
          value={<Money value={nw.netWorth - yearAgo.netWorth} compact="pref" sign="always" tone="gain" />}
          sub={<Pct value={percentChange(nw.netWorth, yearAgo.netWorth)} sign />}
        />
      </MetricStrip>

      <div className="grid gap-px border-b border-rule bg-rule lg:grid-cols-12 [&>*]:bg-paper">
        <Section className="lg:col-span-7" title="Net worth history" meta={`month-end, ${hist.length} ${hist.length === 1 ? "month" : "months"}`} bodyClassName="px-4 pb-5 md:px-6">
          <TrendChart
            height={190}
            label="Net worth by month-end"
            xEvery={3}
            points={hist.map((h) => ({
              label: formatMonth(h.month, "MMM yy"),
              title: formatMonth(h.month, "MMMM yyyy") + (h.month === ws.month ? " (today)" : ""),
              value: h.netWorth,
            }))}
          />
          <p className="mt-3 text-xs text-ink-3">The step in April 2025 is the apartment&rsquo;s revaluation; the dip in early 2025 is the market correction.</p>
        </Section>
        <Section className="lg:col-span-5" title="How quickly you could use it" meta="assets by liquidity" bodyClassName="px-4 pb-5 md:px-6">
          <SegmentBar
            variant="tall"
            label="Assets by liquidity"
            segments={ladder.map((l) => ({ key: l.key, label: l.key, value: assets.filter((a) => a.liquidity === l.key).reduce((s, a) => s + a.value, 0), color: l.color }))}
          />
          <ul className="mt-4 space-y-1.5 text-sm">
            {ladder.map((l) => {
              const v = assets.filter((a) => a.liquidity === l.key).reduce((s, a) => s + a.value, 0);
              return (
                <li key={l.key} className="flex items-baseline justify-between gap-3">
                  <span className="text-ink-2">
                    <span className="font-medium text-ink">{l.key}</span> ·{" "}
                    {l.key === "Available now"
                      ? "savings and cash"
                      : l.key === "Days to sell"
                        ? "deposits, funds, shares"
                        : l.key === "Locked"
                          ? "EPF, PPF, NPS"
                          : "home, plot, car, jewellery"}
                  </span>
                  <Money value={v} compact className="num shrink-0" />
                </li>
              );
            })}
          </ul>
        </Section>
      </div>

      <MovementSection />

      <Section title="Balance sheet" meta="click a group to see what's in it" className="border-b border-rule">
        <TableWrap>
          <table className="tbl min-w-[560px]">
            <thead>
              <tr>
                <th>Assets</th>
                <th className="hidden w-[150px] sm:table-cell">Liquidity</th>
                <th className="r w-[80px]">Share</th>
                <th className="r hidden w-[150px] md:table-cell">{`Since ${formatMonth(prev.month, "MMMM")}`}</th>
                <th className="r w-[140px]">Value</th>
              </tr>
            </thead>
            <tbody>{renderGroup(assets, "asset")}</tbody>
            <tbody>
              <tr>
                <td className="font-semibold">Total assets</td>
                <td className="hidden sm:table-cell" />
                <td />
                <td className="hidden md:table-cell" />
                <td className="r num font-semibold">
                  <Money value={nw.assets} />
                </td>
              </tr>
              <tr>
                <th colSpan={5} className="static! pt-5">
                  Liabilities
                </th>
              </tr>
            </tbody>
            <tbody>{renderGroup(liabilities, "liability")}</tbody>
            <tbody>
              <tr>
                <td className="font-semibold">Total liabilities</td>
                <td className="hidden sm:table-cell" />
                <td />
                <td className="hidden md:table-cell" />
                <td className="r num font-semibold">
                  <Money value={-nw.liabilities} />
                </td>
              </tr>
              <tr className="bg-paper-2">
                <td className="text-base font-[650]">Net worth</td>
                <td className="hidden sm:table-cell" />
                <td />
                <td className="r hidden md:table-cell">
                  <Delta value={nw.netWorth - prev.netWorth} compact className="justify-end text-xs" />
                </td>
                <td className="r num text-base font-[650]">
                  <Money value={nw.netWorth} />
                </td>
              </tr>
            </tbody>
          </table>
        </TableWrap>
        <p className="px-4 py-3 text-xs text-ink-3 md:px-6">
          Each item is counted once: gold bonds and gold funds sit in investments, jewellery and coins under physical gold, and property at its full value with any loan on it as a liability.
        </p>
      </Section>

      <Section
        title="Composition over time"
        meta="assets stacked by type, beside liabilities"
        actions={
          <button type="button" className="btn btn-sm" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable}>
            {asTable ? <BarChart3 size={13} aria-hidden /> : <Table2 size={13} aria-hidden />}
            {asTable ? "View as chart" : "View as table"}
          </button>
        }
        bodyClassName="px-4 pb-6 md:px-6"
      >
        {asTable ? (
          <TableWrap>
            <table className="tbl min-w-[860px]">
              <thead>
                <tr>
                  <th>Month</th>
                  <th className="r">Cash</th>
                  <th className="r">Investments</th>
                  <th className="r">Retirement</th>
                  <th className="r">Real estate</th>
                  <th className="r">Vehicles</th>
                  <th className="r">Gold</th>
                  <th className="r">Liabilities</th>
                  <th className="r">Net worth</th>
                </tr>
              </thead>
              <tbody className="num">
                {[...hist].reverse().map((h) => (
                  <tr key={h.month}>
                    <td>{formatMonth(h.month, "MMM yyyy")}</td>
                    {[h.cash, h.investments, h.retirement, h.realEstate, h.vehicles, h.gold].map((v, i) => (
                      <td key={i} className="r">
                        <Money value={v} compact />
                      </td>
                    ))}
                    <td className="r">
                      <Money value={-h.liabilities} compact />
                    </td>
                    <td className="r font-semibold">
                      <Money value={h.netWorth} compact />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        ) : (
          <Columns
            label={`Assets by type and liabilities, month-end, ${monthSpanLabel(hist[0].month, hist[hist.length - 1].month)}`}
            height={200}
            data={hist.map((h, i) => ({
              label: i % 3 === (hist.length - 1) % 3 ? formatMonth(h.month, "MMM yy") : "",
              title: formatMonth(h.month, "MMMM yyyy"),
              values: { cash: h.cash, investments: h.investments, realEstate: h.realEstate, gold: h.gold, retirement: h.retirement, vehicles: h.vehicles, liabilities: h.liabilities },
              highlight: h.month === ws.month,
            }))}
            series={[
              { key: "cash", label: "Cash", color: "var(--c1)", stack: "a" },
              { key: "investments", label: "Investments", color: "var(--c2)", stack: "a" },
              { key: "realEstate", label: "Real estate", color: "var(--c3)", stack: "a" },
              { key: "gold", label: "Gold", color: "var(--c4)", stack: "a" },
              { key: "retirement", label: "Retirement", color: "var(--c5)", stack: "a" },
              { key: "vehicles", label: "Vehicles", color: "var(--c6)", stack: "a" },
              { key: "liabilities", label: "Liabilities", color: "var(--c-neutral)" },
            ]}
          />
        )}
      </Section>
    </div>
  );
}


/** What moved net worth since the last month-end: saving, market growth, revaluation, and what the records can't explain (the core's `netWorthMovement`). */
function MovementSection() {
  const mv = useOverview().movement;
  return (
    <div className="grid gap-px border-b border-rule bg-rule lg:grid-cols-12 [&>*]:bg-paper">
      <Section
        className="lg:col-span-7"
        title="What moved it"
        meta={mv.from ? `since ${formatDate(mv.from.date, "d MMM yyyy")}` : undefined}
        bodyClassName="px-4 pb-5 md:px-6"
      >
        <Drivers mv={mv} heading={false} />
      </Section>
      <Section className="lg:col-span-5" title="By part" meta={mv.from ? `${formatMonth(mv.from.month, "MMM yyyy")} month-end to now` : undefined} bodyClassName="px-4 pb-5 md:px-6">
        {mv.from ? (
          <table className="w-full text-sm">
            <thead>
              <tr className="label">
                <th className="py-1 text-left font-medium">Part</th>
                <th className="py-1 text-right font-medium">Then</th>
                <th className="py-1 text-right font-medium">Now</th>
                <th className="py-1 text-right font-medium">Change</th>
              </tr>
            </thead>
            <tbody>
              {mv.components.map((c) => {
                const sign = c.key === "liabilities" ? -1 : 1;
                return (
                  <tr key={c.key} className="num border-t border-rule">
                    <td className="py-1.5 text-ink-2">{COMPONENT_LABELS[c.key]}</td>
                    <td className="py-1.5 text-right">
                      <Money value={sign * Math.abs(c.from)} compact />
                    </td>
                    <td className="py-1.5 text-right">
                      <Money value={sign * Math.abs(c.to)} compact />
                    </td>
                    <td className="py-1.5 text-right">
                      <Money value={c.key === "liabilities" ? -(Math.abs(c.to) - Math.abs(c.from)) : c.change} compact sign="always" tone="gain" />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p className="text-sm text-ink-3">Needs a month-end figure to compare with.</p>
        )}
      </Section>
    </div>
  );
}
