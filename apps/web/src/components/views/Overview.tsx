"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronRight, LayoutDashboard } from "lucide-react";
import { OVERVIEW_PERIODS, overviewLayout, type Overview as OverviewData, type OverviewSectionId } from "@myfinancespace/core/overview";
import type { ExplainTopic } from "@myfinancespace/core/insights";
import { formatLongDate, formatMonth, fyLabel, fyMonth } from "@myfinancespace/core/format";
import { usePrefs, useUI } from "@/components/workspace/state";
import { useWorkspace } from "@/components/workspace/data";
import { EmptyPage } from "@/components/ui/EmptyPage";
import { AddButton } from "@/components/records/AddButton";
import { cx } from "@/components/ui/cx";
import { useOverview } from "@/components/overview/useOverview";
import { Briefing, RecordsStatus } from "@/components/overview/Briefing";
import { KpiStrip } from "@/components/overview/KpiStrip";
import { AttentionCenter } from "@/components/overview/AttentionCenter";
import { OutlookPanel } from "@/components/overview/OutlookPanel";
import { SpendingPanel } from "@/components/overview/SpendingPanel";
import { WealthPanel } from "@/components/overview/WealthPanel";
import { ActivityPanel, DebtPanel, GoalsPanel, SetupPanel } from "@/components/overview/SupportPanels";
import { EXPLAIN_TITLES } from "@/components/overview/ExplainPanel";

export function Overview() {
  const ws = useWorkspace();
  if (ws.isEmpty) {
    return (
      <EmptyPage
        title="Overview"
        icon={LayoutDashboard}
        heading="Your workspace is empty"
        body="Where you stand, what changed, what needs you and what is coming up appear here once your accounts, cards and loans are in. Nothing has been added for you, and nothing is estimated for what isn’t recorded. Start with the account your salary comes into."
        action={
          <>
            <AddButton collection="accounts" label="Add an account" primary />
            <AddButton collection="cards" label="Add a credit card" />
            <AddButton collection="loans" label="Add a loan" />
            <AddButton collection="holdings" label="Add an investment" />
          </>
        }
      />
    );
  }
  return <OverviewBody />;
}

/** In a pair, the first panel takes seven of twelve columns and the second five; three share the row evenly. */
function spanFor(row: OverviewSectionId[], k: number): string {
  if (row.length === 1) return "@5xl:col-span-12";
  if (row.length === 2) return k === 0 ? "@5xl:col-span-7" : "@5xl:col-span-5";
  return cx("@3xl:col-span-6 @5xl:col-span-4", k === row.length - 1 && row.length % 2 === 1 && "@3xl:col-span-12");
}

function OverviewBody() {
  const ws = useWorkspace();
  const ov = useOverview();
  const rows = overviewLayout(ov, ws);
  useExplainLink();

  return (
    <div className="@container">
      <Header ov={ov} />

      {/* The first screen: the briefing and the figures, with what needs you alongside. */}
      <div className="grid gap-px border-y border-rule bg-rule @5xl:grid-cols-12 [&>*]:bg-paper">
        <div className="@container min-w-0 @5xl:col-span-8">
          <Briefing ov={ov} />
          <RecordsStatus ov={ov} />
          <KpiStrip ov={ov} />
        </div>
        <AttentionCenter ov={ov} className="@5xl:col-span-4" />
      </div>

      {rows.map((row) => (
        <div key={row.join("-")} className="grid gap-px border-b border-rule bg-rule @3xl:grid-cols-12 @5xl:grid-cols-12 [&>*]:bg-paper">
          {row.map((id, k) => (
            <SectionFor key={id} id={id} ov={ov} className={cx("@container @3xl:col-span-12", spanFor(row, k))} />
          ))}
        </div>
      ))}
    </div>
  );
}

function SectionFor({ id, ov, className }: { id: OverviewSectionId; ov: OverviewData; className: string }) {
  switch (id) {
    case "outlook":
      return <OutlookPanel ov={ov} className={className} />;
    case "spending":
      return <SpendingPanel ov={ov} className={className} />;
    case "wealth":
      return <WealthPanel ov={ov} className={className} />;
    case "debt":
      return <DebtPanel ov={ov} className={className} />;
    case "goals":
      return <GoalsPanel ov={ov} className={className} />;
    case "activity":
      return <ActivityPanel ov={ov} className={className} />;
    case "setup":
      return <SetupPanel ov={ov} className={className} />;
  }
}

function Header({ ov }: { ov: OverviewData }) {
  const ws = useWorkspace();
  const { prefs } = usePrefs();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const setPeriod = (id: string) => {
    const next = new URLSearchParams(params.toString());
    next.set("period", id);
    next.delete("explain");
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };
  return (
    <div className="px-4 pt-4 pb-3 md:px-6 md:pt-5">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <h1 className="text-xl font-[650] tracking-[-0.01em]">Overview</h1>
          <p className="mt-0.5 text-sm text-ink-3">
            {formatLongDate(ws.today)} · {fyLabel(ws.today, prefs.fyStartMonth)}, month {fyMonth(ws.today, prefs.fyStartMonth)} of 12
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="seg" role="group" aria-label="Period for money in and out">
            {OVERVIEW_PERIODS.map((p) => (
              <button key={p.id} type="button" aria-pressed={ov.period.id === p.id} onClick={() => setPeriod(p.id)}>
                {p.label}
              </button>
            ))}
          </div>
          <Link href="/financial-plan" className="btn btn-sm hidden @3xl:inline-flex">
            Financial plan <ChevronRight size={14} aria-hidden />
          </Link>
        </div>
      </div>
      {ov.period.fellBack && (
        <p className="mt-2 text-xs text-ink-3">
          {`${formatMonth(ws.month, "MMMM")} has no records yet, so income and spending show ${ov.period.label}. `}
          <button type="button" className="font-semibold text-pen hover:underline" onClick={() => setPeriod("month")}>
            {`Show ${formatMonth(ws.month, "MMMM")} anyway`}
          </button>
        </p>
      )}
      {ov.period.startsLate && <p className="mt-2 text-xs text-ink-3">{`Your records begin on ${formatLongDate(ov.period.startsLate)}, so this period is counted from then.`}</p>}
    </div>
  );
}

/** `/?explain=spending` or `/?explain=insight:<id>` opens that explanation: every panel has an address (Article 8). */
function useExplainLink() {
  const params = useSearchParams();
  const { inspect } = useUI();
  const raw = params.get("explain");
  const opened = useRef<string | null>(null);
  useEffect(() => {
    if (!raw || opened.current === raw) return;
    opened.current = raw;
    const [topic, ...rest] = raw.split(":");
    if (topic in EXPLAIN_TITLES) inspect({ kind: "explain", id: topic as ExplainTopic, key: rest.length ? rest.join(":") : undefined });
  }, [raw, inspect]);
}
