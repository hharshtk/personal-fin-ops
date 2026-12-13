import { convertToModelMessages, createUIMessageStreamResponse, safeValidateUIMessages, toUIMessageStream, type UIMessage, type UIMessageChunk } from "ai";
import type { ImportPlan, ImportStreamData } from "@myfinancespace/core/imports";
import { apiError, failure, readJson } from "@/server/api";
import { decisionService } from "@/server/decisions";
import { createImportAgent } from "@/server/import-agent";
import { liveImport } from "@/server/imports";
import { importModel, NEEDS_CREDIT, needsCredit } from "@/server/models";
import { caller } from "@/server/records";

/** Filing a few hundred payees takes the decision model a minute or so (or the categoriser a few calls), and a step can wait out a rate limit. */
export const maxDuration = 300;

const MAX_MESSAGES = 40;
const MAX_BODY_BYTES = 512 * 1024;

/** The latest `MAX_MESSAGES`, starting at a message from the user, as models require. */
function recent(messages: UIMessage[]): UIMessage[] {
  const tail = messages.slice(-MAX_MESSAGES);
  const start = tail.findIndex((m) => m.role === "user");
  return start < 0 ? [] : tail.slice(start);
}

/**
 * The plan, each time the agent stores it, as a transient `data-plan` part
 * (`ImportStreamData`) in the same stream: a client runs `planImport` on it to
 * show where every row stands as the agent works, without asking for the
 * import again. Transient parts never join the conversation, so the agent
 * never reads them back. The returned stream passes the agent's own parts
 * through unchanged.
 */
function withPlanUpdates(stream: ReadableStream<UIMessageChunk>): { stream: ReadableStream<UIMessageChunk>; send: (plan: ImportPlan) => void } {
  let controller: TransformStreamDefaultController<UIMessageChunk> | undefined;
  const piped = stream.pipeThrough(
    new TransformStream<UIMessageChunk, UIMessageChunk>({
      start(c) {
        controller = c;
      },
      flush() {
        controller = undefined;
      },
    }),
  );
  const send = (plan: ImportPlan) => {
    const part: { type: `data-${keyof ImportStreamData}`; data: ImportStreamData["plan"]; transient: true } = { type: "data-plan", data: plan, transient: true };
    try {
      controller?.enqueue(part as UIMessageChunk);
    } catch {
      // The stream has closed or the client has gone: the plan is stored either way.
    }
  };
  return { stream: piped, send };
}

/**
 * imports.chat: the import agent's reply, streamed in the AI SDK UI message
 * stream format (Article 12), like `POST /api/v1/chat`. The body is
 * `{ messages }`. The agent changes only the draft's plan; the user saves the
 * import with `imports.commit`. See `@/server/import-agent` for its tools.
 * Beside the agent's parts it streams `data-plan` (see `withPlanUpdates`).
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await caller(request);
  if (c instanceof Response) return c;
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) {
    return apiError(413, "too_large", "This conversation is too long to send. Start the import again.");
  }
  const body = await readJson(request);
  if (body instanceof Response) return body;

  try {
    const stored = await liveImport(c, (await params).id);
    if (stored instanceof Response) return stored;
    if (stored.status === "committed") return apiError(409, "already_committed", "This statement is already imported. Undo it to import it again.");

    const records = await c.repositories.workspace.load(c.user.id, { today: c.today });
    // Set once the response stream exists; plans stored before then are in the next GET.
    let planStored: (plan: ImportPlan) => void = () => undefined;
    const agent = createImportAgent({
      model: importModel(records.preferences.importModel).model,
      decisions: decisionService(records.preferences.importDecisionModel),
      records,
      today: c.today,
      file: stored.file,
      importId: stored.id,
      plan: stored.plan,
      userName: c.user.name,
      savePlan: async (plan) => {
        await c.repositories.imports.savePlan(c.user.id, stored.id, plan);
        planStored(plan);
      },
    });

    // The validator's tool type is untyped (`Tool<unknown>`), which typed tools only fit through a cast.
    const tools = agent.tools as unknown as Parameters<typeof safeValidateUIMessages>[0]["tools"];
    const checked = await safeValidateUIMessages({ messages: body.messages, tools });
    if (!checked.success) return apiError(400, "invalid_messages", "Send the conversation as AI SDK UI messages, ending with the user's message.");
    const messages = recent(checked.data);
    if (!messages.length) return apiError(400, "invalid_messages", "The conversation has no message from the user.");

    const prompt = await convertToModelMessages(messages, { tools: agent.tools, ignoreIncompleteToolCalls: true });
    const result = await agent.stream({ prompt, abortSignal: request.signal });
    const agentStream = toUIMessageStream({
      stream: result.stream,
      tools: agent.tools,
      originalMessages: messages,
      onError: (error) => {
        // Name and message only: provider errors can carry the request, which holds the user's statement.
        console.error("imports.chat failed:", error instanceof Error ? `${error.name}: ${error.message}` : error);
        if (needsCredit(error)) return NEEDS_CREDIT;
        const limited = error instanceof Error && /rate.?limit|resource.?exhausted|quota|too many requests|overloaded|unavailable/i.test(error.message);
        return limited ? "The AI service is at its limit for the moment. Wait a minute, then try again." : "The importer couldn’t answer. Try again.";
      },
    });
    const { stream, send } = withPlanUpdates(agentStream);
    planStored = send;
    return createUIMessageStreamResponse({ stream, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error, "imports.chat");
  }
}
