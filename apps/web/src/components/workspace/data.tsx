"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { isApiErrorBody, type WorkspaceResponse } from "@myfinancespace/core/api";
import { applyCommand, commandRequest, type Command } from "@myfinancespace/core/commands";
import { createWorkspace, type Workspace } from "@myfinancespace/core/workspace";
import { AppLoading } from "@/components/shell/AppLoading";

/**
 * The signed-in user's records from `/api/v1/workspace`, and every figure
 * computed from them. A new account's records are empty, so its screens are
 * too: nothing here falls back to demonstration data.
 *
 * Every change goes through `send`, as a command to the API (Article 3). The
 * change shows at once, computed by the core the way the server computes it;
 * commands go to the server one at a time, in order; and once none are
 * waiting, the records are read again so the server's figures are final
 * (Article 7).
 */
interface WorkspaceData {
  workspace: Workspace;
  /** The records as read, with the commands not yet confirmed applied. */
  records: WorkspaceResponse;
  profile: WorkspaceResponse["profile"];
  preferences: WorkspaceResponse["preferences"];
  /** Reads the records again. */
  reload: () => Promise<void>;
  /** Applies a command now and sends it. Resolves once the server accepts it; rejects with a `CommandError`. */
  send: (command: Command) => Promise<void>;
  /** Commands sent and not yet answered. */
  pending: number;
}

/** A command the server refused, or couldn't be reached for. Branch on `code` (Article 4). */
export class CommandError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "CommandError";
  }
}

const WorkspaceDataContext = createContext<WorkspaceData | null>(null);

type Load = { state: "loading" } | { state: "ready"; response: WorkspaceResponse } | { state: "failed"; message: string };

function toSignIn() {
  window.location.replace(`/sign-in?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
}

/** Reads the workspace. A signed-out request goes back to sign-in, and resolves to nothing. */
async function readWorkspace(): Promise<Load | null> {
  try {
    const response = await fetch("/api/v1/workspace", { cache: "no-store" });
    if (response.status === 401) {
      toSignIn();
      return null;
    }
    const body: unknown = await response.json();
    if (!response.ok) throw new Error(isApiErrorBody(body) ? body.error.message : `The server answered ${response.status}.`);
    return { state: "ready", response: body as WorkspaceResponse };
  } catch (error) {
    return { state: "failed", message: error instanceof Error ? error.message : "Something went wrong." };
  }
}

/** Sends one command's request. Throws a `CommandError` unless the server accepts it. */
async function execute(command: Command): Promise<void> {
  const { method, path, body } = commandRequest(command);
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      cache: "no-store",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new CommandError("network", "Couldn’t reach the server, so that wasn’t saved. Check your connection and try again.");
  }
  if (response.ok) return;
  if (response.status === 401) {
    toSignIn();
    throw new CommandError("unauthenticated", "You’ve been signed out. Sign in again to save changes.");
  }
  const payload: unknown = await response.json().catch(() => null);
  if (isApiErrorBody(payload)) throw new CommandError(payload.error.code, payload.error.message, payload.error.details);
  throw new CommandError(`http_${response.status}`, `The server answered ${response.status}, so that wasn’t saved.`);
}

/**
 * Commands waiting for the server, sent one at a time in the order they were
 * made, so an Undo never overtakes the change it undoes. `version` counts
 * every command, so a read that started before one can be recognised.
 */
function createOutbox() {
  let queue: Promise<unknown> = Promise.resolve();
  let inFlight = 0;
  let version = 0;
  return {
    get busy() {
      return inFlight > 0;
    },
    get version() {
      return version;
    },
    /** Sends `command` after the ones before it. `settled` runs after each answer, with whether none are left. */
    send(command: Command, settled: (waiting: number) => void): Promise<void> {
      version += 1;
      inFlight += 1;
      const run = queue.then(() => execute(command));
      queue = run.catch(() => undefined);
      return run.finally(() => {
        inFlight -= 1;
        settled(inFlight);
      });
    },
  };
}

/** `initial` skips the first read, for records the caller already has (a test, or a server render). */
export function WorkspaceDataProvider({ children, initial }: { children: ReactNode; initial?: WorkspaceResponse }) {
  const [load, setLoad] = useState<Load>(initial ? { state: "ready", response: initial } : { state: "loading" });
  const [pending, setPending] = useState(0);
  const [outbox] = useState(createOutbox);

  const fetchWorkspace = useCallback(async () => {
    const started = outbox.version;
    const result = await readWorkspace();
    // A command made meanwhile would be overwritten by older records: its own read follows.
    if (!result || outbox.busy || outbox.version !== started) return;
    // A failed re-read keeps what is on screen; only the first read shows the error.
    setLoad((current) => (result.state === "failed" && current.state === "ready" ? current : result));
  }, [outbox]);

  useEffect(() => {
    if (initial) return;
    let current = true;
    readWorkspace().then((result) => {
      if (current && result) setLoad(result);
    });
    return () => {
      current = false;
    };
  }, [initial]);

  const send = useCallback(
    (command: Command) => {
      setLoad((current) => (current.state === "ready" ? { state: "ready", response: applyCommand(current.response, command, current.response.today) } : current));
      setPending((n) => n + 1);
      return outbox.send(command, (waiting) => {
        setPending(waiting);
        // Take the server's records as final once nothing else is waiting. A refused command disappears with them.
        if (!waiting) void fetchWorkspace();
      });
    },
    [outbox, fetchWorkspace],
  );

  // Leaving while a change is still on its way would lose it.
  useEffect(() => {
    if (!pending) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending]);

  const value = useMemo<WorkspaceData | null>(
    () =>
      load.state === "ready"
        ? {
            workspace: createWorkspace(load.response, load.response.today),
            records: load.response,
            profile: load.response.profile,
            preferences: load.response.preferences,
            reload: fetchWorkspace,
            send,
            pending,
          }
        : null,
    [load, fetchWorkspace, send, pending],
  );

  if (!value) {
    return (
      <AppLoading>
        {load.state === "failed" ? (
          <div role="alert">
            <p className="text-base font-semibold text-ink">Couldn&apos;t load your workspace</p>
            <p className="mt-1 text-sm text-ink-3">{load.message}</p>
            <button
              type="button"
              className="btn btn-primary mt-5 h-11 w-full sm:h-[30px] sm:w-auto"
              onClick={() => {
                setLoad({ state: "loading" });
                void fetchWorkspace();
              }}
            >
              Try again
            </button>
          </div>
        ) : undefined}
      </AppLoading>
    );
  }

  return <WorkspaceDataContext.Provider value={value}>{children}</WorkspaceDataContext.Provider>;
}

function useWorkspaceData(): WorkspaceData {
  const ctx = useContext(WorkspaceDataContext);
  if (!ctx) throw new Error("useWorkspace outside WorkspaceDataProvider");
  return ctx;
}

/** The signed-in user's workspace: their records, and the figures computed from them as of their today. */
export function useWorkspace(): Workspace {
  return useWorkspaceData().workspace;
}

/** Who is signed in, their stored preferences, and a way to read the records again. */
export function useAccount() {
  const { profile, preferences, reload } = useWorkspaceData();
  return { profile, preferences, reload };
}

/** The raw command channel. Screens use `useRecords()` and the other hooks in `state.tsx`, which report failures. */
export function useCommandChannel() {
  const { send, pending, records } = useWorkspaceData();
  return { send, pending, records };
}
