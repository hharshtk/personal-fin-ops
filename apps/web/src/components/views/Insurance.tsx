"use client";

import { diffDays, formatDate, relativeDays } from "@myfinancespace/core/format";
import { useUI } from "@/components/workspace/state";
import { AddButton } from "@/components/records/AddButton";
import { Money } from "@/components/ui/money";
import { DateMark, Metric, MetricStrip, PageHeader, Section, Tag } from "@/components/ui/primitives";
import { TableWrap } from "@/components/ui/table";
import { cx } from "@/components/ui/cx";
import { useWorkspace } from "@/components/workspace/data";
import { EmptyPage } from "@/components/ui/EmptyPage";
import { ShieldCheck } from "lucide-react";

const TYPE: Record<string, string> = {
  health: "Health",
  parents_health: "Health · parents",
  group_health: "Health · employer",
  term: "Term life",
  vehicle: "Motor",
  home: "Home",
};

export function InsuranceView() {
  const ws = useWorkspace();
  if (!ws.policies.length) {
    return (
      <EmptyPage
        title="Insurance"
        icon={ShieldCheck}
        heading="No insurance policies yet"
        body="Health, life, vehicle and home policies appear here with their cover, premiums and renewal dates."
        action={<AddButton collection="policies" label="Add a policy" primary />}
      />
    );
  }
  return <InsuranceViewBody />;
}

function InsuranceViewBody() {
  const ws = useWorkspace();
  const { inspect, inspector } = useUI();
  const policies = [...ws.policies].sort((a, b) => (a.renewsOn < b.renewsOn ? -1 : 1));
  const life = ws.policies.filter((p) => p.kind === "term").reduce((s, p) => s + p.cover, 0);
  const termCount = ws.policies.filter((p) => p.kind === "term").length;
  const healthSelf = ws.policies.filter((p) => p.kind === "health" || p.kind === "group_health").reduce((s, p) => s + p.cover, 0);
  const premiums = ws.policies.reduce((s, p) => s + p.premium, 0);
  const next = policies.find((p) => p.renewsOn >= ws.today) ?? policies[policies.length - 1];
  const selected = inspector?.kind === "policy" ? inspector.id : null;

  // Cover by what it protects, from the policies as recorded.
  const coverage = [
    { label: "Life", kinds: ["term"] },
    { label: "Your health", kinds: ["health", "group_health"] },
    { label: "Parents' health", kinds: ["parents_health"] },
    { label: "Home & contents", kinds: ["home"] },
    { label: "Vehicles", kinds: ["vehicle"] },
  ]
    .map(({ label, kinds }) => {
      const list = policies.filter((p) => kinds.includes(p.kind));
      const work = list.filter((p) => p.frequency === "Employer-paid");
      const renewal = list.find((p) => p.renewsOn >= ws.today);
      const note = [
        `${list.map((p) => `${p.insurer} ${p.name}`).join(", ")}.`,
        work.length ? "Cover through work ends if you change jobs." : "",
        renewal ? `Next renewal ${formatDate(renewal.renewsOn, "d MMM yyyy")}.` : "",
      ]
        .filter(Boolean)
        .join(" ");
      return { label, have: list.reduce((s, p) => s + p.cover, 0), count: list.length, note };
    })
    .filter((c) => c.count > 0);

  return (
    <div>
      <PageHeader title="Insurance" meta="Policies, cover and renewal dates" actions={<AddButton collection="policies" label="Add policy" primary />} />
      <MetricStrip className="mt-4">
        <Metric label="Life cover" value={<Money value={life} compact="pref" />} sub={termCount === 1 ? "1 term policy" : `${termCount} term policies`} size="lg" />
        <Metric label="Your health cover" value={<Money value={healthSelf} compact="pref" />} sub="Personal plus employer" />
        <Metric label="Premiums a year" value={<Money value={premiums} />} sub={<>about <Money value={premiums / 12} /> a month</>} />
        <Metric label="Next renewal" value={formatDate(next.renewsOn, "d MMM")} sub={`${next.insurer} · ${relativeDays(next.renewsOn, ws.today)}`} onClick={() => inspect({ kind: "policy", id: next.id })} />
      </MetricStrip>

      <Section title="Policies" meta="by renewal date">
        <TableWrap>
          <table className="tbl min-w-[880px]">
            <thead>
              <tr>
                <th>Policy</th>
                <th className="w-[150px]">Type</th>
                <th className="w-[220px]">Covers</th>
                <th className="r w-[120px]">Cover</th>
                <th className="r w-[110px]">Premium</th>
                <th className="w-[150px]">Renews</th>
              </tr>
            </thead>
            <tbody>
              {policies.map((p) => {
                const days = diffDays(p.renewsOn, ws.today);
                return (
                  <tr key={p.id} data-clickable="true" aria-selected={selected === p.id} onClick={() => inspect({ kind: "policy", id: p.id })}>
                    <td>
                      <div className="font-medium text-ink">{p.name}</div>
                      <div className="text-xs text-ink-3">
                        {p.policyNo ? `${p.insurer} · ${p.policyNo}` : p.insurer}
                      </div>
                    </td>
                    <td className="text-ink-2">{TYPE[p.kind]}</td>
                    <td className="max-w-0 truncate text-ink-2">{p.assetId ? ws.getAsset(p.assetId)?.name : p.insured}</td>
                    <td className="r num font-semibold">
                      <Money value={p.cover} compact />
                    </td>
                    <td className="r num text-ink-2">{p.premium ? <Money value={p.premium} /> : <Tag>Employer</Tag>}</td>
                    <td>
                      <DateMark date={p.renewsOn} tone={days <= 30 ? "due" : "default"} /> <span className="text-xs text-ink-3">{p.renewsOn.slice(0, 4)}</span>
                      <div className={cx("text-xs", days <= 30 ? "font-semibold text-red" : "text-ink-3")}>{relativeDays(p.renewsOn, ws.today)}</div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      </Section>

      <Section title="What you're covered for" className="border-t border-rule" bodyClassName="px-4 pb-6 md:px-6">
        <dl className="grid gap-x-10 gap-y-4 md:grid-cols-2 xl:grid-cols-3">
          {coverage.map((c) => (
            <div key={c.label} className="border-t border-rule pt-3">
              <dt className="flex items-baseline justify-between">
                <span className="text-sm font-semibold text-ink">{c.label}</span>
                <Money value={c.have} compact className="figure text-lg" />
              </dt>
              <dd className="mt-1 text-sm text-ink-2">{c.note}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-5 text-xs text-ink-3">These notes describe your policies as recorded; they are not insurance advice.</p>
      </Section>
    </div>
  );
}
