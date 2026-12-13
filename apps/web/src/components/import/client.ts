import { DefaultChatTransport, type UIMessage } from "ai";
import { isApiErrorBody } from "@myfinancespace/core/api";
import type {
  CategorisePayeesResult,
  ImportAnswers,
  ImportDetail,
  ImportNewAccount,
  ImportNewAccountOutcome,
  ImportPlanUpdate,
  ImportProposal,
  ImportProposalOutcome,
  ImportQuestions,
  ImportStreamData,
  ImportSummary,
  UpdatePlanResult,
} from "@myfinancespace/core/imports";

/** The import agent's tools as `/api/v1/imports/<id>/chat` streams them (`@myfinancespace/core/imports`). */
export type ImportAgentTools = {
  updatePlan: { input: ImportPlanUpdate; output: UpdatePlanResult };
  categorisePayees: { input: { note?: string | null }; output: CategorisePayeesResult };
  askUser: { input: ImportQuestions; output: ImportAnswers };
  createAccount: { input: ImportNewAccount; output: ImportNewAccountOutcome };
  proposeImport: { input: ImportProposal; output: ImportProposalOutcome };
};

/** The conversation, with the data parts the route streams beside it (`ImportStreamData`: `data-plan`, transient). */
export type ImportMessage = UIMessage<never, ImportStreamData, ImportAgentTools>;
type Part = ImportMessage["parts"][number];
export type QuestionsPart = Extract<Part, { type: "tool-askUser" }>;
export type NewAccountPart = Extract<Part, { type: "tool-createAccount" }>;
export type ProposalPart = Extract<Part, { type: "tool-proposeImport" }>;

/** `imports.chat` for one import. Any client that speaks the UI message stream can use the same endpoint (Article 12). */
export function importTransport(id: string) {
  return new DefaultChatTransport<ImportMessage>({ api: `/api/v1/imports/${id}/chat` });
}

/** The first message, which starts the agent on a new upload. */
export const START_MESSAGE = "Import this statement.";

/** Forms still waiting for the user, which a typed message answers instead. */
export function openForms(messages: ImportMessage[]): (QuestionsPart | NewAccountPart | ProposalPart)[] {
  return messages.flatMap((m) =>
    m.parts.filter(
      (p): p is QuestionsPart | NewAccountPart | ProposalPart =>
        (p.type === "tool-askUser" || p.type === "tool-createAccount" || p.type === "tool-proposeImport") && p.state === "input-available",
    ),
  );
}

/**
 * Whether to send the conversation back to the agent on its own: when the
 * user has answered every form. Not when the answer saved the import or set
 * it aside, which leaves the agent nothing to do, nor when the user wrote a
 * message instead, which goes with its own request.
 */
export function continueAfterForms({ messages }: { messages: ImportMessage[] }): boolean {
  const last = messages.at(-1);
  if (!last || last.role !== "assistant") return false;
  const lastStep = last.parts.reduce((n, p, i) => (p.type === "step-start" ? i : n), -1);
  const calls = last.parts.slice(lastStep + 1).filter((p) => p.type.startsWith("tool-"));
  if (!calls.length) return false;
  for (const p of calls) {
    if (!("state" in p) || (p.state !== "output-available" && p.state !== "output-error")) return false;
    if ((p.type === "tool-askUser" || p.type === "tool-createAccount") && p.state === "output-available" && p.output.status === "superseded") return false;
    if (p.type === "tool-proposeImport" && p.state === "output-available" && p.output.status !== "changes-requested") return false;
  }
  return true;
}

/** An API refusal, with the server's code and message (Article 4). */
export class ImportApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ImportApiError";
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { cache: "no-store", ...init });
  } catch {
    throw new ImportApiError("network", "Couldn’t reach the server. Check your connection and try again.", 0);
  }
  if (response.status === 401) {
    window.location.replace(`/sign-in?next=${encodeURIComponent(window.location.pathname)}`);
    throw new ImportApiError("unauthenticated", "You’ve been signed out.", 401);
  }
  const body: unknown = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    throw isApiErrorBody(body)
      ? new ImportApiError(body.error.code, body.error.message, response.status)
      : new ImportApiError(`http_${response.status}`, `The server answered ${response.status}.`, response.status);
  }
  return body as T;
}

/** `imports.upload`: the server reads the file and keeps it as a draft. `id` is the client's UUIDv7, so a retry is safe. */
export function uploadStatement(id: string, file: File, signal?: AbortSignal): Promise<ImportDetail> {
  const form = new FormData();
  form.set("id", id);
  form.set("file", file);
  return call<ImportDetail>("/api/v1/imports", { method: "POST", body: form, signal });
}

/** `imports.list`: newest first. */
export function listImports(cursor?: string): Promise<{ items: ImportSummary[]; nextCursor?: string }> {
  return call(`/api/v1/imports${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);
}

/** `imports.get`: the file as the server read it, and the plan as the agent left it. */
export function getImport(id: string): Promise<ImportDetail> {
  return call(`/api/v1/imports/${id}`);
}

/** The file types the upload offers. Others are read too, if they're text. */
export const ACCEPTED_FILES = ".csv,.tsv,.txt,.xlsx,.xls,.xml,.html,.htm,.ofx,.qfx,.json,.pdf,.png,.jpg,.jpeg,.webp,.heic,text/csv,application/pdf,image/*";

/** The conversation stays in this tab, so a reload picks up where it was; the plan itself is on the server. */
export const conversationKey = (id: string) => `myfinancespace:import:${id}`;

/** Forgets every import conversation this tab kept, as when the account starts over. */
export function forgetImportConversations() {
  try {
    for (const key of Object.keys(window.sessionStorage)) if (key.startsWith(conversationKey(""))) window.sessionStorage.removeItem(key);
  } catch {
    /* storage unavailable: nothing was kept */
  }
}
