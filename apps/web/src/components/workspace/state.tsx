"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { Command } from "@myfinancespace/core/commands";
import { storedRecord } from "@myfinancespace/core/commands";
import { uuidv7 } from "@myfinancespace/core/ids";
import { RECORD_NOUNS, deleteBlocker, type AnyRecord, type Collection, type RecordTypes } from "@myfinancespace/core/records";
import { manualTransaction } from "@myfinancespace/core/session-ledger";
import type { EntityRef, EquityActivity, EquityMarketInput, EquityPlan, EquityPlanKind, Transaction } from "@myfinancespace/core/types";
import { DEFAULT_ACCOUNT_PREFERENCES, type AccountPreferences } from "@myfinancespace/core/preferences";
import type { ExplainTopic } from "@myfinancespace/core/insights";
import { CommandError, useAccount, useCommandChannel, useWorkspace } from "./data";

/** A UUIDv7 for a record this client creates (Article 6). */
export function newRecordId() {
  return uuidv7(Date.now(), crypto.getRandomValues(new Uint8Array(10)));
}

/* ───────────── UI (inspector, palette, toasts) ───────────── */

export type InspectTarget =
  | EntityRef
  | { kind: "new-transaction"; id: string; preset?: Partial<Transaction> }
  | { kind: "edit-transaction"; id: string }
  /** Adding a record (`id` is `new-<collection>`, and `newId` the id it gets, when the caller needs to know it) or editing one (`recordId`). */
  | { kind: "record-form"; id: string; collection: Collection; recordId?: string; preset?: Record<string, unknown>; newId?: string }
  | { kind: "equity-plan"; id: string }
  | { kind: "new-equity-plan"; id: EquityPlanKind }
  | { kind: "edit-equity-plan"; id: string }
  | { kind: "equity-activity"; id: string; action: EquityActivity["kind"]; recordId?: string }
  | { kind: "equity-inputs"; id: string }
  /** How a figure on the overview is worked out, or an insight in full (`key`: the insight or merchant). */
  | { kind: "explain"; id: ExplainTopic; key?: string };

/** The inspector target that adds a record to `collection`, optionally starting from `preset`, and with the id `newId` when the caller watches for it. */
export const addRecord = (collection: Collection, preset?: Record<string, unknown>, newId?: string): InspectTarget => ({
  kind: "record-form",
  id: `new-${collection}`,
  collection,
  preset,
  ...(newId && { newId }),
});

/** The inspector target that edits a record. */
export const editRecord = (collection: Collection, recordId: string): InspectTarget => ({ kind: "record-form", id: recordId, collection, recordId });

export interface Toast {
  id: number;
  message: string;
  tone?: "default" | "success" | "critical";
  action?: { label: string; run: () => void };
}

/** A request to listen to the user, from the mic button (`pointer`) or by holding or tapping Space (`key`). */
export interface VoiceRequest {
  id: number;
  via: "key" | "pointer";
  /** `performance.now()` when it was asked for, to tell a held Space from a tap. */
  at: number;
}

interface UICtx {
  inspector: InspectTarget | null;
  /** Open a target in the inspector. Drill-downs from inside the inspector keep a back stack. */
  inspect: (t: InspectTarget, opts?: { push?: boolean }) => void;
  inspectorBack: () => void;
  canGoBack: boolean;
  closeInspector: () => void;
  paletteOpen: boolean;
  setPaletteOpen: (v: boolean) => void;
  shortcutsOpen: boolean;
  setShortcutsOpen: (v: boolean) => void;
  navOpen: boolean;
  setNavOpen: (v: boolean) => void;
  toasts: Toast[];
  toast: (t: Omit<Toast, "id">) => void;
  dismissToast: (id: number) => void;
  /** The voice assistant, while it is open. */
  voice: VoiceRequest | null;
  listen: (via: VoiceRequest["via"]) => void;
  closeVoice: () => void;
}
const UIContext = createContext<UICtx | null>(null);

let toastSeq = 0;
let voiceSeq = 0;

/** Inspector, palette, navigation and toasts. Records and preferences live in `WorkspaceDataProvider` and save through the API. */
export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [stack, setStack] = useState<InspectTarget[]>([]);
  const inspector = stack.length ? stack[stack.length - 1] : null;
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [voice, setVoice] = useState<VoiceRequest | null>(null);
  const listen = useCallback((via: VoiceRequest["via"]) => {
    voiceSeq += 1;
    const request = { id: voiceSeq, via, at: performance.now() };
    setVoice((open) => open ?? request);
  }, []);
  const closeVoice = useCallback(() => setVoice(null), []);

  const dismissToast = useCallback((id: number) => setToasts((ts) => ts.filter((t) => t.id !== id)), []);
  const toast = useCallback(
    (t: Omit<Toast, "id">) => {
      toastSeq += 1;
      const id = toastSeq;
      setToasts((ts) => [...ts.slice(-2), { ...t, id }]);
      window.setTimeout(() => dismissToast(id), t.tone === "critical" ? 9000 : 5000);
    },
    [dismissToast],
  );

  const ui = useMemo<UICtx>(
    () => ({
      inspector,
      inspect: (t, opts) => setStack((s) => (opts?.push && s.length ? [...s.slice(-8), t] : [t])),
      inspectorBack: () => setStack((s) => s.slice(0, -1)),
      canGoBack: stack.length > 1,
      closeInspector: () => setStack([]),
      paletteOpen,
      setPaletteOpen,
      shortcutsOpen,
      setShortcutsOpen,
      navOpen,
      setNavOpen,
      toasts,
      toast,
      dismissToast,
      voice,
      listen,
      closeVoice,
    }),
    [inspector, stack.length, paletteOpen, shortcutsOpen, navOpen, toasts, toast, dismissToast, voice, listen, closeVoice],
  );

  return <UIContext.Provider value={ui}>{children}</UIContext.Provider>;
}

export function useUI() {
  const ctx = useContext(UIContext);
  if (!ctx) throw new Error("useUI outside WorkspaceProvider");
  return ctx;
}

/* ───────────── Commands ───────────── */

/**
 * Sends a command and reports a refusal in a toast. The change shows at once;
 * if the server refuses it, the records are read again and it disappears.
 * Resolves to whether the server accepted it.
 */
export function useSend() {
  const { send } = useCommandChannel();
  const { toast } = useUI();
  return useCallback(
    (command: Command) =>
      send(command).then(
        () => true,
        (error: unknown) => {
          toast({ message: error instanceof CommandError ? error.message : "That change wasn’t saved. Try again.", tone: "critical" });
          return false;
        },
      ),
    [send, toast],
  );
}

/** Create, update, delete and restore any record (`@myfinancespace/core/records`), saved through the API. */
export function useRecords() {
  const ws = useWorkspace();
  const { records } = useCommandChannel();
  const send = useSend();
  const { toast } = useUI();

  return useMemo(
    () => ({
      /** The record as stored, to edit it. */
      get: <C extends Collection>(collection: C, id: string): RecordTypes[C] | undefined => storedRecord(records, collection, id, ws.today),
      create: (collection: Collection, record: AnyRecord) => send({ type: "create", collection, record }),
      update: (collection: Collection, id: string, patch: Record<string, unknown>) => send({ type: "update", collection, id, patch }),
      /** Why the record can't be deleted yet, if anything still uses it. */
      deleteBlocker: (collection: Collection, id: string) => deleteBlocker(records, collection, id),
      /**
       * Deletes the record, with Undo in the toast. When other records still
       * use it, says so instead and deletes nothing. Returns whether it went.
       */
      remove: (collection: Collection, id: string, { label }: { label?: string } = {}) => {
        const blocker = deleteBlocker(records, collection, id);
        if (blocker) {
          toast({ message: blocker, tone: "critical" });
          return false;
        }
        const record = storedRecord(records, collection, id, ws.today);
        if (!record) return false;
        void send({ type: "delete", collection, id });
        const noun = RECORD_NOUNS[collection];
        toast({
          message: `${label ?? noun.charAt(0).toUpperCase() + noun.slice(1)} deleted`,
          action: { label: "Undo", run: () => void send({ type: "restore", collection, id, record }) },
        });
        return true;
      },
    }),
    [records, ws.today, send, toast],
  );
}

/**
 * The record once the server has it: it's in the workspace and no change is
 * still on its way, so a refused create has already gone again. Undefined
 * until then.
 */
export function useSavedRecord<C extends Collection>(collection: C, id: string): RecordTypes[C] | undefined {
  const ws = useWorkspace();
  const { records, pending } = useCommandChannel();
  return pending ? undefined : storedRecord(records, collection, id, ws.today);
}

/* ───────────── Preferences ───────────── */

/** Account-level preferences (Article 11). The type and the defaults live in the core. */
export type Prefs = AccountPreferences;

/** The account's preferences. A change saves to the account at once, and syncs to its other devices. */
export function usePrefs() {
  const { preferences } = useAccount();
  const send = useSend();
  const prefs = useMemo<Prefs>(() => ({ ...DEFAULT_ACCOUNT_PREFERENCES, ...preferences }), [preferences]);
  const setPref = useCallback(<K extends keyof Prefs>(key: K, value: Prefs[K]) => void send({ type: "preferences.update", patch: { [key]: value } }), [send]);
  const resetPrefs = useCallback(() => void send({ type: "preferences.update", patch: DEFAULT_ACCOUNT_PREFERENCES }), [send]);
  return { prefs, setPref, resetPrefs };
}

/* ───────────── Starting over ───────────── */

/**
 * Empties the account (`workspace.reset`): every record goes, on every
 * device, and the sign-in, profile and preferences stay. `confirm` is what
 * the user typed (`confirmsReset`). The screens empty at once; resolves to
 * whether the server did it, and a refusal is reported in a toast.
 */
export function useWorkspaceReset() {
  const send = useSend();
  return useCallback((confirm: string) => send({ type: "workspace.reset", confirm }), [send]);
}

/* ───────────── Ledger ───────────── */

/** The transactions, and the commands that change them. */
export function useLedger() {
  const ws = useWorkspace();
  const send = useSend();
  const txns = ws.transactions;
  const paidOccurrences = useMemo(() => ws.paidOccurrenceIds(txns), [ws, txns]);
  return useMemo(
    () => ({
      txns,
      paidOccurrences,
      /** Records a transaction the user entered and returns it at once; the server stores it in the background. */
      addTxn: (t: Omit<Transaction, "id" | "source" | "status">): Transaction => {
        const txn = manualTransaction(newRecordId(), t);
        void send({ type: "create", collection: "transactions", record: txn });
        return txn;
      },
      /** `patch` is a JSON merge patch: `null` clears a field. */
      updateTxn: (id: string, patch: Record<string, unknown>) => void send({ type: "update", collection: "transactions", id, patch }),
      deleteTxn: (id: string) => void send({ type: "delete", collection: "transactions", id }),
      restoreTxn: (t: Transaction) => void send({ type: "restore", collection: "transactions", id: t.id, record: t }),
    }),
    [txns, paidOccurrences, send],
  );
}

/* ───────────── Employee equity ───────────── */

export function useEmployeeEquity() {
  const ws = useWorkspace();
  const send = useSend();
  return useMemo(
    () => ({
      plans: ws.equityPlans,
      inputs: ws.equityMarketInputs,
      savePlan: (plan: EquityPlan) => void send({ type: "equityPlans.save", plan }),
      deletePlan: (id: string) => void send({ type: "equityPlans.delete", id }),
      saveInput: (input: EquityMarketInput) => void send({ type: "equityMarketInputs.save", input }),
    }),
    [ws, send],
  );
}
