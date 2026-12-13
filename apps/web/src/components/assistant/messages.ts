import { DefaultChatTransport, type UIMessage } from "ai";
import type {
  AssistantOverview,
  AssistantReplyMetadata,
  CategoryTotalsQuery,
  CategoryTotalsResult,
  ProposalOutcome,
  TransactionProposal,
  TransactionQuery,
  TransactionQueryResult,
} from "@myfinancespace/core/assistant";

/** The assistant's tools as `/api/v1/chat` streams them (`@myfinancespace/core/assistant`). */
export type AssistantTools = {
  proposeTransactions: { input: TransactionProposal; output: ProposalOutcome };
  getOverview: { input: { sections?: string[] }; output: Partial<AssistantOverview> };
  findTransactions: { input: TransactionQuery; output: TransactionQueryResult };
  totalsByCategory: { input: CategoryTotalsQuery; output: CategoryTotalsResult };
};

/** Assistant messages carry what their reply used and cost (`AssistantReplyMetadata`). */
export type AssistantMessage = UIMessage<AssistantReplyMetadata, never, AssistantTools>;

export type ProposalPart = Extract<AssistantMessage["parts"][number], { type: "tool-proposeTransactions" }>;

/** `chat.send`. The swap point Article 12 names: any client that speaks the UI message stream can use the same endpoint. */
export const assistantTransport = new DefaultChatTransport<AssistantMessage>({ api: "/api/v1/chat" });

/** What the assistant is doing while a read tool runs, in words. */
export const lookupLabels: Record<string, string> = {
  "tool-getOverview": "Checking your accounts…",
  "tool-findTransactions": "Looking through your transactions…",
  "tool-totalsByCategory": "Adding up your categories…",
};

/** Proposals still waiting for the user, which a new message supersedes. */
export function openProposals(messages: AssistantMessage[]): ProposalPart[] {
  return messages.flatMap((m) => m.parts.filter((p): p is ProposalPart => p.type === "tool-proposeTransactions" && p.state === "input-available"));
}
