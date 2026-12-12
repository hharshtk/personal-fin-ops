"use client";

import Link from "next/link";
import {
  BriefcaseBusiness,
  ChevronDown,
  ChevronRight,
  FileText,
  HandCoins,
  Landmark,
  ShieldCheck,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Money } from "@/components/ui/money";
import { DateMark, EmptyState, InspectButton, PageHeader, Progress, Section, Tag } from "@/components/ui/primitives";
import { formatDate, fyLabel } from "@myfinancespace/core/format";
import type { CashAccount, Goal, ISODate } from "@myfinancespace/core/types";
import type { Workspace } from "@myfinancespace/core/workspace";
import { useAccount, useWorkspace } from "@/components/workspace/data";

type PlanArea = {
  id: string;
  title: string;
  icon: LucideIcon;
  summary: ReactNode;
  status: string;
  tone?: "amber" | "green";
  progress?: number;
  description: string;
  records: { name: string; detail?: string; value: ReactNode }[];
  sources: ReactNode;
  review?: { date: ISODate; task: string };
};

const sourceClass = "inline-flex min-h-8 items-center rounded-sm text-sm font-medium text-pen underline-offset-4 hover:underline";

/** Sample receivables, shown to the demonstration account only: the app doesn't record money owed to you yet. */
const DEMO_RECEIVABLES = [
  { name: "Lumen Labs invoice #019", date: "2026-12-02", amount: 14750 },
  { name: "Work travel reimbursement", date: "2026-12-07", amount: 6250 },
];

/**
 * The planning areas for this workspace. Emergency fund and retirement come
 * from the user's own goals of those kinds. The other areas describe records
 * the app can't store yet (tax papers, receivables, payslips, nominees), so
 * only the demonstration account shows them, as samples.
 */
function planAreas(ws: Workspace, isDemo: boolean): PlanArea[] {
  const areas: PlanArea[] = [];
  const goalOf = (kind: Goal["kind"]) => ws.goals.find((g) => g.kind === kind);
  const categoryHref = (name: string) => {
    const category = ws.categories.find((c) => c.name === name);
    return category ? `/transactions?category=${category.id}&period=all` : undefined;
  };

  if (isDemo) {
    const consulting = categoryHref("Freelance");
    areas.push(
      {
        id: "tax-records",
        title: "Taxes & filing",
        icon: FileText,
        summary: fyLabel(ws.today),
        status: "2 records to collect",
        tone: "amber",
        description: "Gather records for your salary, consulting income and investments in one checklist.",
        records: [
          { name: "Salary slips", value: "On hand through November" },
          { name: "Consulting TDS certificate", value: "To collect" },
          { name: "Broker capital gains statement", value: "To collect" },
        ],
        sources: <>
          {consulting && <Link className={sourceClass} href={consulting}>Consulting transactions</Link>}
          <Link className={sourceClass} href="/reports">Reports</Link>
        </>,
        review: { date: "2026-11-27", task: "Review tax records" },
      },
      {
        id: "receivables",
        title: "Money owed to you",
        icon: HandCoins,
        summary: <Money value={DEMO_RECEIVABLES.reduce((sum, record) => sum + record.amount, 0)} className="num" />,
        status: "2 payments pending",
        description: "Track expected payments separately from cash already received.",
        records: DEMO_RECEIVABLES.map(({ name, date, amount }) => ({
          name,
          detail: `Expected ${formatDate(date, "d MMM yyyy")}`,
          value: <Money value={amount} className="num" />,
        })),
        sources: consulting ? <Link className={sourceClass} href={consulting}>Received consulting payments</Link> : null,
        review: { date: DEMO_RECEIVABLES[0].date, task: "Check consulting payment" },
      },
    );
  }

  const emergencyGoal = goalOf("emergency");
  if (emergencyGoal) {
    const emergency = ws.goalProgress(emergencyGoal.id);
    const deposits = emergencyGoal.allocations
      .map((a) => (a.ref.kind === "account" ? ws.getAccount(a.ref.id) : undefined))
      .filter((a) => a?.maturityDate) as CashAccount[];
    const nextMaturity = deposits.map((a) => a.maturityDate!).filter((d) => d >= ws.today).sort()[0];
    areas.push({
      id: "emergency-fund",
      title: "Emergency fund",
      icon: ShieldCheck,
      summary: <><Money value={emergency.saved} compact="pref" className="num" /> set aside</>,
      status: emergencyGoal.status === "behind" ? "Below target" : "On plan",
      tone: emergencyGoal.status === "behind" ? "amber" : "green",
      progress: emergency.ratio,
      description: "The accounts and deposits allocated to your emergency goal.",
      records: [
        { name: "Goal target", value: <Money value={emergencyGoal.target} className="num" /> },
        { name: "Still to set aside", value: <Money value={Math.max(0, emergency.gap)} className="num" /> },
        { name: "Target date", value: formatDate(emergencyGoal.targetDate) },
      ],
      sources: <>
        <InspectButton className={sourceClass} target={{ kind: "goal", id: emergencyGoal.id }}>Emergency fund goal</InspectButton>
        {deposits[0] && <Link className={sourceClass} href={`/accounts/${deposits[0].id}`}>Reserve deposit</Link>}
        <Link className={sourceClass} href="/budget">Budget & cash flow</Link>
      </>,
      review: nextMaturity ? { date: nextMaturity, task: "Review emergency reserve deposit" } : undefined,
    });
  }

  const retirementGoal = goalOf("retirement");
  if (retirementGoal) {
    const retirement = ws.goalProgress(retirementGoal.id);
    areas.push({
      id: "retirement",
      title: "Retirement",
      icon: Landmark,
      summary: <><Money value={retirement.saved} compact="pref" className="num" /> allocated</>,
      status: retirementGoal.status === "behind" ? "Below plan" : "On plan",
      tone: retirementGoal.status === "behind" ? "amber" : "green",
      progress: retirement.ratio,
      description: "Your retirement goal brings together the holdings and accounts earmarked for it.",
      records: [
        { name: "Target in today’s money", value: <Money value={retirementGoal.target} className="num" /> },
        { name: "Planned each month", value: <Money value={retirementGoal.monthlyPlan} className="num" /> },
        { name: "Target date", value: formatDate(retirementGoal.targetDate) },
      ],
      sources: <>
        <InspectButton className={sourceClass} target={{ kind: "goal", id: retirementGoal.id }}>Retirement goal</InspectButton>
        <Link className={sourceClass} href="/investments">Investment holdings</Link>
      </>,
    });
  }

  if (isDemo) {
    const salary = categoryHref("Salary");
    const epf = ws.holdings.find((h) => h.name === "EPF");
    const term = ws.policies.find((p) => p.kind === "term");
    const salaryAccount = ws.cashAccounts.find((a) => a.role.startsWith("Salary account"));
    areas.push(
      {
        id: "pay-benefits",
        title: "Pay & benefits",
        icon: BriefcaseBusiness,
        summary: "Salary, EPF and equity",
        status: "1 statement to review",
        tone: "amber",
        description: "See salary deposits alongside benefits that appear on your payslip or in separate accounts.",
        records: [
          { name: "November payslip", value: "On hand" },
          { name: "Employer EPF contribution", value: "Review payroll statement" },
          { name: "Employee stock plans", value: "See equity schedule" },
        ],
        sources: <>
          {salary && <Link className={sourceClass} href={salary}>Salary transactions</Link>}
          {epf && <InspectButton className={sourceClass} target={{ kind: "holding", id: epf.id }}>EPF holding</InspectButton>}
          <Link className={sourceClass} href="/employee-equity">Employee equity</Link>
        </>,
      },
      {
        id: "estate",
        title: "Estate & nominees",
        icon: Wallet,
        summary: "Bank, insurance and will records",
        status: "2 items to review",
        tone: "amber",
        description: "Keep track of where key documents are held and which nominations need a review.",
        records: [
          { name: "Salary account nominee", value: "Recorded" },
          { name: "Term life nominee", value: "Verify with insurer" },
          { name: "Will and document location", value: "To record" },
        ],
        sources: <>
          {salaryAccount && <Link className={sourceClass} href={`/accounts/${salaryAccount.id}`}>Salary account</Link>}
          {term && <InspectButton className={sourceClass} target={{ kind: "policy", id: term.id }}>Term life policy</InspectButton>}
        </>,
      },
    );
  }
  return areas;
}

function openArea(id: string) {
  const area = document.getElementById(id);
  if (!(area instanceof HTMLDetailsElement)) return;
  area.open = true;
  const summary = area.querySelector("summary");
  summary?.focus({ preventScroll: true });
  summary?.scrollIntoView({ block: "nearest" });
}

function PlanningArea({ area, initiallyOpen }: { area: PlanArea; initiallyOpen: boolean }) {
  const Icon = area.icon;

  return (
    <details id={area.id} name="financial-plan-areas" open={initiallyOpen || undefined} className="group border-b border-rule">
      <summary className="grid min-h-12 cursor-pointer scroll-mt-14 list-none grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-3 hover:bg-paper-2 focus-visible:outline-offset-[-2px] group-open:bg-paper-2 md:px-6 @3xl:grid-cols-[auto_minmax(0,1fr)_9.75rem_auto] [&::-webkit-details-marker]:hidden">
        <Icon size={17} className="text-ink-3 group-open:text-pen" aria-hidden />
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-0.5">
          <span className="min-w-38 text-base font-semibold text-ink">{area.title}</span>
          <span className="text-sm text-ink-3">{area.summary}</span>
        </span>
        <Tag tone={area.tone} className="col-start-2 row-start-2 mt-1 w-fit @3xl:col-start-3 @3xl:row-start-1 @3xl:mt-0">{area.status}</Tag>
        <ChevronDown size={16} className="col-start-3 row-start-1 text-ink-3 group-open:rotate-180 @3xl:col-start-4" aria-hidden />
      </summary>
      <div className="border-t border-rule px-4 pt-3 pb-2 md:px-6">
        <p className="max-w-[65ch] text-sm text-ink-2">{area.description}</p>
        {area.progress !== undefined && (
          <div className="mt-3 flex items-center gap-3">
            <Progress className="max-w-52 flex-1" value={area.progress} />
            <span className="num text-xs text-ink-3">{Math.round(area.progress * 100)}% of target</span>
          </div>
        )}
        <dl className="mt-2 divide-y divide-rule text-sm">
          {area.records.map(({ name, detail, value }) => (
            <div key={name} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-1.5">
              <dt className="text-ink">
                {name}
                {detail && <span className="mt-0.5 block text-xs text-ink-3">{detail}</span>}
              </dt>
              <dd className="text-ink-2">{value}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-1 flex flex-wrap gap-x-4 border-t border-rule pt-1">{area.sources}</div>
      </div>
    </details>
  );
}

export function FinancialPlan() {
  const ws = useWorkspace();
  const { profile } = useAccount();
  const areas = planAreas(ws, profile.isDemo);
  const reviews = areas
    .flatMap(({ id, review }) => (review ? [{ id, ...review }] : []))
    .sort((a, b) => a.date.localeCompare(b.date));
  return (
    <div className="@container">
      <PageHeader
        title="Financial plan"
        meta="Track money you’re expecting, reserves you’re building, and records you need to keep current."
        actions={profile.isDemo ? <p className="text-xs text-ink-3">Demonstration data as of {formatDate(ws.today)}</p> : undefined}
      />
      {areas.length === 0 ? (
        <div className="mt-4 border-t border-rule px-4 md:px-6">
          <EmptyState
            icon={Landmark}
            title="Nothing to plan yet"
            body="Planning areas appear here once you have an emergency fund or retirement goal."
          />
        </div>
      ) : (
      <div className="mt-4 grid border-t border-rule @4xl:grid-cols-[minmax(0,1fr)_16rem] @6xl:grid-cols-[minmax(0,1fr)_19rem]">
        <Section id="planning-areas" title="Planning areas" className="@4xl:border-r @4xl:border-rule">
          <div className="border-t border-rule">
            {areas.map((area, index) => <PlanningArea key={area.id} area={area} initiallyOpen={index === 0} />)}
          </div>
        </Section>
        <Section id="planning-reviews" title="Upcoming reviews" className="pb-2">
          {reviews.length === 0 ? (
            <p className="border-y border-rule px-4 py-3 text-sm text-ink-3 md:px-5">Nothing to review.</p>
          ) : (
          <ol className="border-y border-rule">
            {reviews.map(({ id, date, task }) => (
              <li key={id} className="border-b border-rule last:border-b-0">
                <button type="button" onClick={() => openArea(id)} className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left text-sm hover:bg-paper-2 hover:text-pen focus-visible:outline-offset-[-2px] md:px-5">
                  <time dateTime={date} className="w-12 shrink-0"><DateMark date={date} /></time>
                  <span className="flex-1 font-medium">{task}</span>
                  <ChevronRight size={14} className="shrink-0 text-ink-3" aria-hidden />
                </button>
              </li>
            ))}
          </ol>
          )}
        </Section>
      </div>
      )}
    </div>
  );
}
