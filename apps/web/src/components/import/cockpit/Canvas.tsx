"use client";

import { ArrowDownLeft, ArrowUpRight, Cpu, Inbox, Layers, Split } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { formatDate } from "@myfinancespace/core/format";
import { LANES, type BoardBucket, type BoardItem } from "@myfinancespace/core/import-progress";
import { cx } from "@/components/ui/cx";
import { Tag } from "@/components/ui/primitives";
import type { Focus } from "./focus";
import { AnimatedNumber, useMoneyFormat, useMotion, useProcess } from "./hooks";
import type { LaneSlot } from "./motion";
import type { EngineView } from "./process";
import { VirtualList } from "./VirtualList";
import { CAUSE_SHORT, groupColor, LANE_HINTS, laneName } from "./words";

/** How long a check's count waits, so it rises about as the rows flying past land. (Tile counts wait for their own rows.) */
const LAND_DELAY = 1_200;
const ROW_HEIGHT = 56;

type Open = (focus: Focus) => void;

/**
 * The board: rows waiting to be settled on the left, the decision model in
 * the middle, and where rows end up on the right: the user's categories and
 * the lanes for duplicates, rows left out, rows the layout can't read, and
 * rows waiting on the user. Everything on it is a count or a row of the
 * import as it stands (`importBoard`); the motion store moves it.
 */
export function Canvas({ onOpen, focus }: { onOpen: Open; focus: Focus | null }) {
  const agentBusy = useProcess((s) => s.agent.busy);
  const engineStatus = useProcess((s) => s.engine.status);
  const engineActive = engineStatus === "running" || engineStatus === "starting";

  return (
    <section aria-label="Live import board" className="grid gap-3 md:grid-cols-2 xl:h-[38rem] xl:grid-cols-[minmax(15rem,19rem)_1.25rem_minmax(18rem,1fr)_1.25rem_minmax(22rem,1.35fr)] xl:gap-0">
      <IncomingColumn onOpen={onOpen} focus={focus} />
      <Connector active={agentBusy} />
      <EngineColumn onOpen={onOpen} />
      <Connector active={engineActive} />
      <DestinationsColumn onOpen={onOpen} focus={focus} />
    </section>
  );
}

function Column({ title, icon, count, meta, children, className, dock }: { title: string; icon: ReactNode; count?: ReactNode; meta?: ReactNode; children: ReactNode; className?: string; dock?: string }) {
  return (
    <div className={cx("flex min-h-0 min-w-0 flex-col rounded-md border border-rule-2 bg-paper", className)} data-dock={dock}>
      <div className="flex items-center gap-2 border-b border-rule px-3 py-2">
        <span className="text-ink-3" aria-hidden>
          {icon}
        </span>
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        {count !== undefined && <span className="figure text-sm text-ink-2 tabular-nums">{count}</span>}
        {meta && <span className="ml-auto min-w-0 truncate text-2xs text-ink-3">{meta}</span>}
      </div>
      {children}
    </div>
  );
}

/** A thin path between columns; dots run along it while work flows that way. Decoration only. */
function Connector({ active }: { active: boolean }) {
  return (
    <div aria-hidden className="hidden xl:flex xl:items-center">
      <span className={cx("import-connector", active && "is-active")} />
    </div>
  );
}

/* ───────────── Incoming ───────────── */

function IncomingColumn({ onOpen, focus }: { onOpen: Open; focus: Focus | null }) {
  const base = useProcess((s) => s.base);
  const board = useProcess((s) => s.board);
  const waiting: BoardItem[] = [];
  board.rows.forEach((r, i) => {
    if (r.phase === "waiting") waiting.push(base.items[i]);
  });
  const total = board.counts.total;
  // The first rows come in one after another when the page opens; after that, rows just sit in the queue.
  const [arriving, setArriving] = useState(true);
  useEffect(() => {
    const timer = window.setTimeout(() => setArriving(false), 1400);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <Column
      title="Incoming"
      icon={<Inbox size={14} />}
      count={<AnimatedNumber value={waiting.length} />}
      meta={total ? `of ${total.toLocaleString("en-IN")} read` : undefined}
      className="h-[22rem] md:h-[26rem] xl:h-auto"
      dock="incoming"
    >
      <VirtualList
        items={waiting}
        rowHeight={ROW_HEIGHT}
        itemKey={(item) => item.row}
        className="min-h-0 flex-1"
        label="Transactions waiting to be settled"
        empty={
          <p className="px-4 py-8 text-center text-sm text-ink-3">
            {total ? "Every row read is on its way or settled." : "No rows were read from this statement."}
          </p>
        }
        render={(item, index) => (
          <IncomingCard item={item} onOpen={onOpen} selected={focus?.kind === "row" && focus.row === item.row} delay={arriving && index < 14 ? index * 45 : undefined} />
        )}
      />
      {waiting.length > 0 && (
        <p className="border-t border-rule px-3 py-1.5 text-2xs text-ink-3">The agent settles accounts and rules for these first.</p>
      )}
    </Column>
  );
}

function IncomingCard({ item, onOpen, selected, delay }: { item: BoardItem; onOpen: Open; selected: boolean; delay?: number }) {
  const amount = item.transaction?.amount ?? item.amount;
  const moneyIn = amount !== undefined && amount > 0;
  const format = useMoneyFormat();
  return (
    <button
      type="button"
      data-flight-row={item.row}
      onClick={() => onOpen({ kind: "row", row: item.row })}
      aria-current={selected || undefined}
      className={cx(
        "flex h-full w-full items-center gap-2.5 border-b border-rule px-3 text-left transition-colors hover:bg-paper-2 focus-visible:bg-paper-2 focus-visible:outline-none",
        selected && "bg-pen-wash",
        delay !== undefined && "import-arrive",
      )}
      style={delay !== undefined ? { animationDelay: `${delay}ms` } : undefined}
    >
      <span className={cx("grid size-6 shrink-0 place-items-center rounded-full", moneyIn ? "bg-green-wash text-green" : "bg-paper-3 text-ink-3")} aria-hidden>
        {moneyIn ? <ArrowDownLeft size={12} /> : <ArrowUpRight size={12} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-ink">{item.payee || item.description}</span>
        <span className="flex min-w-0 items-center gap-1.5 text-2xs text-ink-3">
          {item.date && <span className="shrink-0">{formatDate(item.date, "d MMM")}</span>}
          <span className="truncate">{item.label}</span>
          {item.cause && <span className="shrink-0 rounded-[3px] bg-paper-3 px-1 text-ink-2">{CAUSE_SHORT[item.cause] ?? "Waiting"}</span>}
        </span>
      </span>
      {amount !== undefined && (
        <span className={cx("num shrink-0 text-sm", moneyIn ? "text-green" : "text-ink")}>
          <span className="sr-only">{moneyIn ? "Money in " : "Money out "}</span>
          {format(amount)}
        </span>
      )}
    </button>
  );
}

/* ───────────── The Decision Engine ───────────── */

const ENGINE_STATUS: Record<EngineView["status"], { label: string; dot: string }> = {
  standby: { label: "Standby", dot: "bg-c-neutral" },
  starting: { label: "Starting", dot: "bg-c3 anim-deciding" },
  running: { label: "Deciding", dot: "bg-c3 anim-deciding" },
  done: { label: "Done", dot: "bg-c1" },
  stopped: { label: "Stopped", dot: "bg-red" },
};

function EngineColumn({ onOpen }: { onOpen: Open }) {
  const engine = useProcess((s) => s.engine);
  const counts = useProcess((s) => s.board.counts);
  const lanes = useMotion((s) => s.lanes);
  const status = ENGINE_STATUS[engine.status];
  const inEngine = counts.queued + counts.deciding;
  const busy = engine.status === "running" || engine.status === "starting";
  const share = engine.total ? engine.done / engine.total : 0;

  return (
    <Column
      title="Decision Engine"
      icon={<Cpu size={14} />}
      meta={
        <span className="inline-flex items-center gap-1.5">
          <span className={cx("size-1.5 rounded-full", status.dot)} aria-hidden />
          <span className="text-ink-2">{status.label}</span>
        </span>
      }
      className="xl:h-auto"
      dock="engine"
    >
      <div className="space-y-2 border-b border-rule px-3 py-2.5">
        <p className="truncate text-2xs text-ink-3" title="The model deciding payees, as your settings choose it">
          <span className="font-medium text-ink-2">{engine.model}</span>
          {engine.kind === "decision" ? " · one payee per request" : " · in batches, with the agent’s model"}
          {engine.parallel > 1 && ` · up to ${engine.parallel} at once`}
        </p>
        {engine.status === "standby" ? (
          <p className="text-sm text-ink-2">Payees your rules and past choices can’t place come here. The agent hands them over once the accounts are settled.</p>
        ) : (
          <>
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span className="text-ink-2">
                <AnimatedNumber value={engine.done} className="figure text-ink" /> of {engine.total.toLocaleString("en-IN")} payees
              </span>
              {inEngine > 0 && (
                <span className="text-2xs text-ink-3">
                  <AnimatedNumber value={inEngine} /> rows in the engine
                </span>
              )}
            </div>
            <div className="h-1 overflow-hidden rounded-full bg-c-track" aria-hidden>
              <span className="seg-fill block h-full w-full origin-left bg-c3" style={{ transform: `scaleX(${share})` }} />
            </div>
            {engine.message && engine.status !== "running" && <p className="text-xs text-ink-3">{engine.message}</p>}
          </>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {lanes.length > 0 && (
          <ul className="space-y-1 px-2 py-2" aria-label="Payees being decided">
            {lanes.map((slot, i) => (
              <li key={slot ? `s${slot.id}` : `e${i}`}>
                <Lane slot={slot} />
              </li>
            ))}
          </ul>
        )}
        {busy && lanes.length === 0 && <p className="px-3 py-3 text-sm text-ink-3">Waiting for the first decisions…</p>}
        <Recent engine={engine} />
      </div>

      <Checks onOpen={onOpen} />
    </Column>
  );
}

function Lane({ slot }: { slot: LaneSlot | null }) {
  const format = useMoneyFormat(true);
  if (!slot) return <div className="h-11 rounded-sm border border-dashed border-rule" aria-hidden />;
  const d = slot.decision;
  const verdict = slot.state === "verdict";
  const outcome = !d ? "" : d.outcome === "filed" ? (d.category ?? "Filed") : d.outcome === "left" ? "Left with the catch-all" : "Couldn’t decide";
  return (
    <div className={cx("relative flex h-11 items-center gap-2 overflow-hidden rounded-sm border px-2.5", verdict ? "border-rule bg-paper-2" : "import-lane-scan border-rule-2 bg-paper")}>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-ink">{slot.name}</span>
        <span className="block truncate text-2xs text-ink-3">
          {slot.rows.toLocaleString("en-IN")} row{slot.rows === 1 ? "" : "s"}
          {slot.amount ? ` · ${format(slot.amount)}` : ""}
        </span>
      </span>
      {verdict ? (
        <span className="anim-pop flex min-w-0 max-w-[55%] items-center gap-1.5 text-xs">
          <span aria-hidden className="text-ink-3">
            →
          </span>
          <span className={cx("truncate font-medium", d?.outcome === "filed" ? "text-ink" : "text-ink-3")}>{outcome}</span>
          {d?.confidence !== undefined && <span className="num shrink-0 text-2xs text-ink-3">{Math.round(d.confidence * 100)}%</span>}
        </span>
      ) : (
        <span className="text-2xs text-ink-3">deciding</span>
      )}
    </div>
  );
}

/** The latest decisions while it runs; once it is done, where its payees went. */
function Recent({ engine }: { engine: EngineView }) {
  if (engine.status === "done" || engine.status === "stopped") {
    const tallies = engine.tallies.slice(0, 6);
    if (!tallies.length) return null;
    return (
      <div className="px-3 py-2">
        <p className="label mb-1">Where its payees went</p>
        <ul className="space-y-0.5 text-xs">
          {tallies.map((t) => (
            <li key={t.category ?? "left"} className="flex justify-between gap-2">
              <span className={cx("truncate", t.category ? "text-ink-2" : "text-ink-3")}>{t.category ?? "Left with the catch-all"}</span>
              <span className="num shrink-0 text-ink-3">
                {t.payees} payee{t.payees === 1 ? "" : "s"} · {t.rows} row{t.rows === 1 ? "" : "s"}
              </span>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  const latest = engine.latest.slice(-5).reverse();
  if (!latest.length) return null;
  return (
    <div className="px-3 py-2">
      <p className="label mb-1">Latest decisions</p>
      <ul className="space-y-0.5 text-xs" aria-live="off">
        {latest.map((d) => (
          <li key={d.key} className="anim-decision-in flex justify-between gap-2 rounded-[3px] px-1 -mx-1">
            <span className="truncate text-ink-2">{d.payee}</span>
            <span className={cx("shrink-0 truncate", d.outcome === "filed" ? "text-ink" : "text-ink-3")}>
              {d.outcome === "filed" ? d.category : d.outcome === "left" ? "catch-all" : "refused"}
              {d.confidence !== undefined && <span className="num ml-1.5 text-ink-3">{Math.round(d.confidence * 100)}%</span>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What the ledger's own rules did, row by row: counts of the board, not stages of a process. */
function Checks({ onOpen }: { onOpen: Open }) {
  const counts = useProcess((s) => s.board.counts);
  const duplicatesFlying = useMotion((s) => s.inFlight[LANES.duplicate] ?? 0);
  const items: { label: string; value: ReactNode; open?: Focus }[] = [
    { label: "Accounts identified", value: `${counts.settledSources}/${counts.sources}` },
    { label: "Duplicates found", value: <AnimatedNumber value={Math.max(0, counts.duplicates - duplicatesFlying)} />, open: { kind: "bucket", key: LANES.duplicate } },
    { label: "Internal transfers", value: <AnimatedNumber value={counts.transfers} delay={LAND_DELAY} /> },
    { label: "Refunds", value: <AnimatedNumber value={counts.refunds} delay={LAND_DELAY} /> },
    { label: "Filed by the engine", value: <AnimatedNumber value={counts.byEngine} delay={LAND_DELAY} /> },
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-3 gap-y-1 border-t border-rule px-3 py-2 text-xs">
      {items.map((c) => (
        <div key={c.label} className="flex min-w-0 items-baseline justify-between gap-2">
          <dt className="truncate text-ink-3">
            {c.open ? (
              <button type="button" className="hover:text-ink hover:underline" onClick={() => onOpen(c.open!)}>
                {c.label}
              </button>
            ) : (
              c.label
            )}
          </dt>
          <dd className="num shrink-0 text-ink-2">{c.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/* ───────────── Destinations ───────────── */

const LANE_ORDER = ["asked", LANES.duplicate, LANES.excluded, LANES.failed] as const;
const LANE_DOT: Record<string, string> = { asked: "bg-amber", [LANES.duplicate]: "bg-c-neutral", [LANES.excluded]: "bg-c-neutral", [LANES.failed]: "bg-red" };

function DestinationsColumn({ onOpen, focus }: { onOpen: Open; focus: Focus | null }) {
  const board = useProcess((s) => s.board);
  const categories = useProcess((s) => s.base.categories);
  const order = useMotion((s) => s.order);
  const pulses = useMotion((s) => s.pulses);
  const inFlight = useMotion((s) => s.inFlight);
  const buckets = new Map(board.buckets.map((b) => [b.key, b]));
  const filed = order.filter((key) => (buckets.get(key)?.rows ?? 0) > 0);
  const focused = focus?.kind === "bucket" ? focus.key : undefined;
  // Counts leave out rows still flying there, so they rise as the rows land.
  const landed = (rows: number, place: string) => Math.max(0, rows - (inFlight[place] ?? 0));
  const laneCount = (key: string) => landed(key === "asked" ? board.counts.asked : (buckets.get(key)?.rows ?? 0), key);
  const classifiedFlying = Object.entries(inFlight).reduce((n, [place, rows]) => (place.startsWith("bucket:") ? n + rows : n), 0);

  return (
    <Column
      title="Categorized"
      icon={<Layers size={14} />}
      count={<AnimatedNumber value={Math.max(0, board.counts.classified - classifiedFlying)} />}
      meta={filed.length ? `${filed.length} categor${filed.length === 1 ? "y" : "ies"}` : undefined}
      className="md:col-span-2 xl:col-span-1 xl:h-auto"
    >
      <div className="min-h-[9rem] flex-1 overflow-y-auto overscroll-contain p-2">
        {filed.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-ink-3">Rows land in your categories as they’re settled.</p>
        ) : (
          <ul className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 xl:grid-cols-2 2xl:grid-cols-3" aria-label="Categories">
            {filed.map((key) => (
              <li key={key}>
                <CategoryTile bucket={buckets.get(key)!} rows={landed(buckets.get(key)!.rows, `bucket:${key}`)} category={categories[key]} pulse={pulses[key] ?? 0} selected={focused === key} onOpen={onOpen} />
              </li>
            ))}
          </ul>
        )}
      </div>
      <ul className="grid grid-cols-2 gap-px border-t border-rule bg-rule sm:grid-cols-4 [&>li]:bg-paper" aria-label="Other outcomes">
        {LANE_ORDER.map((key) => {
          const n = laneCount(key);
          return (
            <li key={key}>
              <button
                type="button"
                data-dock={key}
                onClick={() => onOpen({ kind: "bucket", key })}
                title={LANE_HINTS[key]}
                aria-current={focused === key || undefined}
                className={cx("relative flex min-h-12 w-full flex-col justify-center overflow-hidden px-3 py-1.5 text-left hover:bg-paper-2", focused === key && "bg-pen-wash", key === "asked" && n > 0 && "bg-amber-wash/60")}
              >
                {(pulses[key] ?? 0) > 0 && <span key={pulses[key]} className="import-tile-flash" style={{ background: "var(--c-neutral)" }} aria-hidden />}
                <span className="flex items-center gap-1.5 text-2xs text-ink-3">
                  <span className={cx("size-1.5 shrink-0 rounded-full", LANE_DOT[key])} aria-hidden />
                  <span className="truncate">{laneName(key)}</span>
                </span>
                <AnimatedNumber value={n} className={cx("figure text-base tabular-nums", n ? "text-ink" : "text-ink-3")} />
              </button>
            </li>
          );
        })}
      </ul>
    </Column>
  );
}

function CategoryTile({
  bucket,
  rows,
  category,
  pulse,
  selected,
  onOpen,
}: {
  bucket: BoardBucket;
  /** Its rows that have landed: the rest are still flying to it. */
  rows: number;
  category: { name: string; group: Parameters<typeof groupColor>[0]; isNew: boolean } | undefined;
  pulse: number;
  selected: boolean;
  onOpen: Open;
}) {
  const format = useMoneyFormat(true);
  const color = groupColor(category?.group);
  const amount = Math.abs(bucket.moneyOut) >= bucket.moneyIn ? bucket.moneyOut : bucket.moneyIn;
  return (
    <button
      type="button"
      data-dock={`bucket:${bucket.key}`}
      onClick={() => onOpen({ kind: "bucket", key: bucket.key })}
      aria-current={selected || undefined}
      className={cx(
        "relative flex min-h-[4.25rem] w-full flex-col overflow-hidden rounded-sm border bg-paper py-1.5 pr-2 pl-3 text-left transition-colors hover:border-ink-3",
        selected ? "border-pen" : "border-rule",
      )}
    >
      <span className="absolute inset-y-0 left-0 w-[3px]" style={{ background: color }} aria-hidden />
      {pulse > 0 && <span key={pulse} className="import-tile-flash" style={{ background: color }} aria-hidden />}
      <span className="flex min-w-0 items-center gap-1">
        <span className="truncate text-xs font-medium text-ink">{category?.name ?? "Category"}</span>
        {category?.isNew && (
          <Tag tone="pen" className="shrink-0">
            New
          </Tag>
        )}
      </span>
      <span className="mt-auto flex items-baseline justify-between gap-2">
        <AnimatedNumber value={rows} className="figure text-lg leading-tight text-ink" />
        <span className={cx("num truncate text-2xs", amount > 0 ? "text-green" : "text-ink-3")}>{amount ? format(amount) : ""}</span>
      </span>
      {(bucket.byEngine > 0 || bucket.refunds > 0) && (
        <span className="flex gap-2 text-2xs text-ink-3">
          {bucket.byEngine > 0 && (
            <span className="inline-flex items-center gap-0.5" title="Rows the Decision Engine filed here">
              <Cpu size={9} aria-hidden /> {bucket.byEngine}
              <span className="sr-only"> filed by the Decision Engine</span>
            </span>
          )}
          {bucket.refunds > 0 && (
            <span className="inline-flex items-center gap-0.5" title="Refunds">
              <Split size={9} aria-hidden /> {bucket.refunds}
              <span className="sr-only"> refund{bucket.refunds === 1 ? "" : "s"}</span>
            </span>
          )}
        </span>
      )}
    </button>
  );
}
