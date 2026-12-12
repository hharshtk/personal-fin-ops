"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Bell, ChevronRight, Menu, Mic, Moon, Plus, Search, Sun } from "lucide-react";
import { activeNav } from "./nav";
import { useTheme } from "./theme";
import { usePrefs, useUI } from "@/components/workspace/state";
import { initialsOf } from "@myfinancespace/core/auth";
import { authClient, signOutAndReload } from "@/components/auth/client";
import { formatDate, fyLabel } from "@myfinancespace/core/format";
import { SeverityIcon } from "@/components/ui/primitives";
import { cx } from "@/components/ui/cx";
import { useAccount, useWorkspace } from "@/components/workspace/data";
import type { Workspace } from "@myfinancespace/core/workspace";
import { useOverview } from "@/components/overview/useOverview";
import { whenText } from "@/components/overview/AttentionCenter";

function crumbFor(pathname: string, ws: Workspace): { label: string; href?: string }[] {
  if (pathname === "/transcribe") return [{ label: "Voice transcription" }];
  const nav = activeNav(pathname);
  if (!nav) return [{ label: "Not found" }];
  const crumbs: { label: string; href?: string }[] = [{ label: nav.label, href: nav.href }];
  const seg = pathname.split("/").filter(Boolean);
  if (seg.length > 1) {
    const id = decodeURIComponent(seg[1]);
    const name = ws.getAccount(id)?.name ?? ws.getCard(id)?.name ?? ws.getLoan(id)?.name;
    crumbs.push({ label: name ?? id });
  }
  return crumbs;
}

/** The same insights as the overview, in the same order, with dismissed and snoozed ones left out. */
function AttentionMenu() {
  const [open, setOpen] = useState(false);
  const ov = useOverview();
  const { inspect } = useUI();
  const items = ov.insights.active;
  const critical = items.filter((i) => i.severity === "critical").length;
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  // Close when this route is hidden by Activity
  useLayoutEffect(() => () => setOpen(false), []);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        className="btn btn-ghost btn-icon relative"
        aria-label={`Needs attention: ${items.length} open${critical ? `, ${critical} urgent` : ""}`}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((o) => !o)}
      >
        <Bell size={17} strokeWidth={1.9} aria-hidden />
        {items.length > 0 && (
          <span
            className={cx(
              "absolute -top-0.5 -right-0.5 grid h-4 min-w-4 place-items-center rounded-full px-1 text-[10px] font-bold text-white",
              critical ? "bg-red" : "bg-ink-2",
            )}
            aria-hidden
          >
            {items.length}
          </span>
        )}
      </button>
      {open && (
        <div className="anim-pop absolute top-full right-0 z-50 mt-2 w-[380px] max-w-[calc(100vw-24px)] overflow-hidden rounded-md border border-rule-2 bg-paper shadow-[var(--shadow-pop)]">
          <div className="flex items-center justify-between border-b border-rule px-4 py-2.5">
            <span className="section-title">Needs attention</span>
            <Link href="/" className="text-xs font-medium text-pen hover:underline" onClick={() => setOpen(false)}>
              Open overview
            </Link>
          </div>
          <ul className="max-h-[60vh] overflow-y-auto">
            {items.map((it) => {
              const when = whenText(it);
              return (
                <li key={it.id} className="border-b border-rule last:border-0">
                  <button
                    type="button"
                    className="flex w-full gap-3 px-4 py-2.5 text-left hover:bg-paper-2"
                    onClick={() => {
                      setOpen(false);
                      inspect({ kind: "explain", id: "insight", key: it.id });
                    }}
                  >
                    <span className="mt-0.5">
                      <SeverityIcon severity={it.severity} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-start justify-between gap-2">
                        <span className="text-sm font-semibold text-ink">{it.headline}</span>
                        {when && <span className={cx("shrink-0 text-xs", it.days !== undefined && it.days <= 0 ? "font-semibold text-red" : "text-ink-3")}>{when}</span>}
                      </span>
                      {it.evidence[0] && <span className="mt-0.5 block text-xs text-ink-3">{it.evidence[0]}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
            {!items.length && <li className="px-4 py-5 text-sm text-ink-3">Nothing needs you right now.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

/** Today, and how far the records reach: every figure rests on them. Opens the details. */
function RecordsChip({ demo, fy, today }: { demo: boolean; fy: string; today: string }) {
  const ov = useOverview();
  const { inspect } = useUI();
  const f = ov.freshness;
  const behind = (f.state === "stale" || f.state === "lagging") && f.lastActivity;
  return (
    <button
      type="button"
      onClick={() => inspect({ kind: "explain", id: "freshness" })}
      className="hidden h-8 items-center rounded-[3px] px-2 text-xs whitespace-nowrap text-ink-3 hover:bg-paper-2 xl:inline-flex"
      title={demo ? "All figures are demonstration data" : "Today, in your time zone, and the last day with records"}
    >
      {fy} · {formatDate(today, "d MMM yyyy")}
      {behind && (
        <span className="ml-1.5 font-semibold text-amber">{`· records to ${formatDate(f.lastActivity!, "d MMM")}`}</span>
      )}
    </button>
  );
}

/** The signed-in user's initials. Opens who is signed in, Settings and Sign out. */
function AccountMenu() {
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const { data } = authClient.useSession();
  const { toast } = useUI();
  const ref = useRef<HTMLDivElement>(null);
  const name = data?.user.name;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  // Close when this route is hidden by Activity
  useLayoutEffect(() => () => setOpen(false), []);

  async function signOut() {
    setSigningOut(true);
    if (await signOutAndReload()) return;
    setSigningOut(false);
    toast({ message: "Couldn't sign out. Try again.", tone: "critical" });
  }

  return (
    <div className="relative ml-0.5" ref={ref}>
      <button
        type="button"
        className="grid size-7 shrink-0 place-items-center rounded-full bg-paper-3 text-[11px] font-bold text-ink-2 hover:bg-pen-wash hover:text-pen"
        aria-label={name ? `Account: ${name}` : "Account"}
        aria-expanded={open}
        aria-haspopup="true"
        onClick={() => setOpen((o) => !o)}
      >
        {name ? initialsOf(name) : ""}
      </button>
      {open && (
        <div className="anim-pop absolute top-full right-0 z-50 mt-2 w-[260px] max-w-[calc(100vw-24px)] overflow-hidden rounded-md border border-rule-2 bg-paper shadow-[var(--shadow-pop)]">
          <div className="border-b border-rule px-4 py-3">
            <span className="block truncate text-sm font-semibold text-ink">{data?.user.name ?? "Signed in"}</span>
            {data && <span className="mt-0.5 block truncate text-xs text-ink-3">{data.user.email}</span>}
          </div>
          <Link href="/settings" className="block border-b border-rule px-4 py-2.5 text-sm text-ink hover:bg-paper-2" onClick={() => setOpen(false)}>
            Settings
          </Link>
          <button type="button" className="block w-full px-4 py-2.5 text-left text-sm text-ink hover:bg-paper-2 disabled:opacity-50" onClick={signOut} disabled={signingOut}>
            {signingOut ? "Signing out…" : "Sign out"}
          </button>
        </div>
      )}
    </div>
  );
}

export function Topbar() {
  const ws = useWorkspace();
  const { profile } = useAccount();
  const pathname = usePathname();
  const crumbs = crumbFor(pathname, ws);
  const { setPaletteOpen, setNavOpen, inspect, listen } = useUI();
  const { resolved, toggle } = useTheme();
  const { prefs } = usePrefs();

  return (
    <header className="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-2 border-b border-rule bg-paper/95 px-2 backdrop-blur-[2px] md:px-4" data-noprint>
      <button type="button" className="btn btn-ghost btn-icon md:hidden" aria-label="Open navigation" onClick={() => setNavOpen(true)}>
        <Menu size={18} aria-hidden />
      </button>

      <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
        <ol className="flex min-w-0 items-center gap-1 text-sm">
          <li className="hidden shrink-0 text-ink-3 lg:block">
            <Link href="/" className="hover:text-ink">
              MyFinanceSpace
            </Link>
          </li>
          {crumbs.map((c, i) => (
            <li key={i} className={cx("flex min-w-0 items-center gap-1", i === 0 && "max-lg:[&>svg]:hidden")}>
              <ChevronRight size={14} className="shrink-0 text-ink-3" aria-hidden />
              {c.href && i < crumbs.length - 1 ? (
                <Link href={c.href} className="truncate text-ink-3 hover:text-ink">
                  {c.label}
                </Link>
              ) : (
                <span className="truncate font-semibold text-ink" aria-current="page">
                  {c.label}
                </span>
              )}
            </li>
          ))}
        </ol>
      </nav>

      <button
        type="button"
        onClick={() => setPaletteOpen(true)}
        className="hidden h-8 w-[300px] items-center gap-2 rounded-[3px] border border-rule-2 bg-paper-2 px-2.5 text-sm text-ink-3 transition-colors hover:border-ink-3 hover:text-ink-2 lg:flex"
        aria-label="Search or jump to (Ctrl K)"
      >
        <Search size={15} aria-hidden />
        <span className="flex-1 text-left">Search accounts, bills, transactions…</span>
        <span className="kbd">Ctrl K</span>
      </button>
      <button type="button" onClick={() => setPaletteOpen(true)} className="btn btn-ghost btn-icon lg:hidden" aria-label="Search">
        <Search size={17} aria-hidden />
      </button>

      <RecordsChip demo={profile.isDemo} fy={fyLabel(ws.today, prefs.fyStartMonth)} today={ws.today} />

      <button
        type="button"
        className="btn btn-icon border-pen text-pen hover:bg-pen-wash"
        onClick={() => listen("pointer")}
        aria-label="Speak to add a transaction or ask about your money"
        title="Speak (hold Space)"
      >
        <Mic size={16} aria-hidden />
      </button>
      <button type="button" className="btn btn-primary hidden sm:inline-flex" onClick={() => inspect({ kind: "new-transaction", id: "new" })} title="Add transaction (N)">
        <Plus size={15} strokeWidth={2.4} aria-hidden />
        Add
      </button>
      <button type="button" className="btn btn-primary btn-icon sm:hidden" onClick={() => inspect({ kind: "new-transaction", id: "new" })} aria-label="Add transaction">
        <Plus size={16} strokeWidth={2.4} aria-hidden />
      </button>

      <AttentionMenu />

      <button type="button" className="btn btn-ghost btn-icon" onClick={toggle} aria-label={resolved === "dark" ? "Switch to light theme" : "Switch to dark theme"}>
        {resolved === "dark" ? <Sun size={17} aria-hidden /> : <Moon size={17} aria-hidden />}
      </button>
      <AccountMenu />
    </header>
  );
}
