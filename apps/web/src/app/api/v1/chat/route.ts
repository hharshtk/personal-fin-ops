import { convertToModelMessages, createUIMessageStreamResponse, safeValidateUIMessages, toUIMessageStream, type TextStreamPart, type ToolSet, type UIMessage } from "ai";
import type { AssistantReplyMetadata } from "@myfinancespace/core/assistant";
import { DEFAULT_ACCOUNT_PREFERENCES } from "@myfinancespace/core/preferences";
import { createWorkspace } from "@myfinancespace/core/workspace";
import { apiError, failure, readJson } from "@/server/api";
import { assistantModelId, createAssistant } from "@/server/assistant";
import { caller } from "@/server/records";

/** A spoken sentence takes a second or two; a question that looks through months of records, longer. */
export const maxDuration = 60;

/** A long conversation, with room to spare. Older messages than this aren't sent to the model. */
const MAX_MESSAGES = 40;
const MAX_BODY_BYTES = 512 * 1024;

/**
 * Reports the reply's model when it starts, and when it ends what its model
 * calls used and cost (`AssistantReplyMetadata`). AI Gateway reports each
 * call's host and bill with that call's end.
 */
function replyMetadata(model: string) {
  let startedAt = performance.now();
  let steps = 0;
  let cost: number | undefined;
  let provider: string | undefined;
  return ({ part }: { part: TextStreamPart<ToolSet> }): AssistantReplyMetadata | undefined => {
    if (part.type === "start") {
      startedAt = performance.now();
      return { model };
    }
    if (part.type === "finish-step") {
      steps++;
      const gateway = part.providerMetadata?.gateway as { cost?: unknown; routing?: { finalProvider?: unknown } } | undefined;
      const billed = Number(gateway?.cost);
      if (typeof gateway?.cost === "string" && Number.isFinite(billed)) cost = (cost ?? 0) + billed;
      if (typeof gateway?.routing?.finalProvider === "string") provider = gateway.routing.finalProvider;
      return undefined;
    }
    if (part.type !== "finish") return undefined;
    const usage = part.totalUsage;
    return {
      model,
      ...(provider && { provider }),
      steps,
      usage: {
        inputTokens: usage.inputTokens,
        cachedInputTokens: usage.inputTokenDetails?.cacheReadTokens,
        outputTokens: usage.outputTokens,
        reasoningTokens: usage.outputTokenDetails?.reasoningTokens,
        totalTokens: usage.totalTokens,
      },
      // Sub-cent sums: ten places keep every digit the gateway reports.
      ...(cost !== undefined && { cost: { amount: cost.toFixed(10).replace(/\.?0+$/, ""), currency: "USD" } }),
      durationMs: Math.round(performance.now() - startedAt),
    };
  };
}

/** The latest `MAX_MESSAGES`, starting at a message from the user, as models require. */
function recent(messages: UIMessage[]): UIMessage[] {
  const tail = messages.slice(-MAX_MESSAGES);
  const start = tail.findIndex((m) => m.role === "user");
  return start < 0 ? [] : tail.slice(start);
}

/**
 * chat.send: the assistant's reply to a conversation, streamed in the AI SDK
 * UI message stream format (Article 12). The body is `{ messages }`, the
 * conversation as UI messages. Signed-in users only, because every call
 * spends AI credit; the assistant reads only the caller's own records. See
 * `@myfinancespace/core/assistant` for its tools and what they return, and
 * for the reply's metadata (`AssistantReplyMetadata`).
 */
export async function POST(request: Request) {
  const c = await caller(request);
  if (c instanceof Response) return c;
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) {
    return apiError(413, "too_large", "This conversation is too long to send. Start a new one.");
  }
  const body = await readJson(request);
  if (body instanceof Response) return body;

  try {
    const records = await c.repositories.workspace.load(c.user.id, { today: c.today });
    const preferences = { ...DEFAULT_ACCOUNT_PREFERENCES, ...records.preferences };
    const assistant = createAssistant(createWorkspace(records, c.today), { name: c.user.name, preferences });

    // The validator's tool type is untyped (`Tool<unknown>`), which typed tools only fit through a cast.
    const tools = assistant.tools as unknown as Parameters<typeof safeValidateUIMessages>[0]["tools"];
    const checked = await safeValidateUIMessages({ messages: body.messages, tools });
    if (!checked.success) return apiError(400, "invalid_messages", "Send the conversation as AI SDK UI messages, ending with the user's message.");
    const messages = recent(checked.data);
    if (!messages.length) return apiError(400, "invalid_messages", "The conversation has no message from the user.");

    // A proposal still on screen when the user wrote again has no answer yet; the model doesn't need it.
    const prompt = await convertToModelMessages(messages, { tools: assistant.tools, ignoreIncompleteToolCalls: true });
    const result = await assistant.stream({ prompt, abortSignal: request.signal });
    const stream = toUIMessageStream({
      stream: result.stream,
      tools: assistant.tools,
      originalMessages: messages,
      messageMetadata: replyMetadata(assistantModelId()),
      onError: (error) => {
        // Name and message only: provider errors can carry the request, which holds the user's records.
        console.error("chat.send failed:", error instanceof Error ? `${error.name}: ${error.message}` : error);
        return "The assistant couldn’t answer. Try again.";
      },
    });
    return createUIMessageStreamResponse({ stream, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failure(error, "chat.send");
  }
}
