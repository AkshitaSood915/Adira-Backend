import { env } from "../config/env.js";
import { repository } from "./db/repository.js";
import { AppError } from "../utils/AppError.js";
import { sanitizeUntrustedText } from "./safetyService.js";

export function deriveConversationTitle(firstQuery = "") {
  const cleaned = sanitizeUntrustedText(firstQuery).replace(/\s+/g, " ").trim();
  if (!cleaned) return "New conversation";
  return cleaned.length > 56 ? `${cleaned.slice(0, 53).trimEnd()}...` : cleaned;
}

/**
 * Produces a concise extractive summary of older messages when conversation history
 * grows past MEMORY_SUMMARY_THRESHOLD so prompts stay small and cost-efficient.
 */
export function buildRollingSummary(existingSummary = "", olderMessages = []) {
  if (!olderMessages.length) return existingSummary;

  const userPoints = olderMessages
    .filter((m) => m.role === "user")
    .map((m) => m.content.replace(/\s+/g, " ").trim().slice(0, 140));

  const assistantHints = olderMessages
    .filter((m) => m.role === "assistant")
    .slice(-2)
    .map((m) => m.content.replace(/\s+/g, " ").trim().slice(0, 140));

  const parts = [];
  if (existingSummary) parts.push(existingSummary.trim());
  if (userPoints.length) parts.push(`User asked about: ${userPoints.join("; ")}.`);
  if (assistantHints.length) parts.push(`Recent guidance covered: ${assistantHints.join(" | ")}.`);

  const merged = parts.join(" ");
  return merged.length > 900 ? `...${merged.slice(-897)}` : merged;
}

/**
 * Resolves pronoun/follow-up queries (e.g., "how do I file it?") by attaching context
 * from the most recent user message for better RAG retrieval.
 */
export function expandFollowUpQuery(query, recentHistory = []) {
  const trimmed = String(query).trim();
  const wordLen = trimmed.split(/\s+/).length;
  const hasFollowUpCue =
    /\b(it|this|that|they|them|those|these|more|explain\s+more|what\s+about|how\s+about|also|there|same)\b/i.test(
      trimmed
    );

  if (recentHistory.length === 0 || (wordLen > 9 && !hasFollowUpCue)) {
    return trimmed;
  }

  const lastUserMsg = [...recentHistory].reverse().find((m) => m.role === "user");
  if (!lastUserMsg) return trimmed;
  return `${lastUserMsg.content.slice(0, 180)} — ${trimmed}`;
}

export async function getOwnedConversation(conversationId, userId) {
  const conv = await repository.getConversation(conversationId);
  if (!conv) {
    throw AppError.notFound("Conversation not found");
  }
  if (conv.userId !== userId) {
    throw AppError.forbidden("You do not have access to this conversation");
  }
  return conv;
}

export async function getConversationContext(conversationId, userId) {
  const conv = await getOwnedConversation(conversationId, userId);
  const allMessages = await repository.listMessages(conversationId, { limit: 200 });

  let summary = conv.summary || "";
  let recentHistory = allMessages;

  if (allMessages.length > env.MEMORY_MAX_MESSAGES) {
    const cutoff = allMessages.length - env.MEMORY_MAX_MESSAGES;
    const older = allMessages.slice(0, cutoff);
    recentHistory = allMessages.slice(cutoff);

    if (allMessages.length >= env.MEMORY_SUMMARY_THRESHOLD) {
      summary = buildRollingSummary(summary, older);
    }
  }

  return {
    conversation: conv,
    summary,
    recentHistory,
    totalMessages: allMessages.length,
  };
}

export async function persistTurn({ conversationId, userId, query, answer, sources = [], metadata = {} }) {
  const conv = await getOwnedConversation(conversationId, userId);

  const userMsg = await repository.addMessage(conversationId, {
    userId,
    role: "user",
    content: query,
    sources: [],
    metadata: {},
  });

  const assistantMsg = await repository.addMessage(conversationId, {
    userId,
    role: "assistant",
    content: answer,
    sources,
    metadata,
  });

  const patch = {};
  if (conv.messageCount === 0 || conv.title === "New conversation") {
    patch.title = deriveConversationTitle(query);
  }

  const allMessages = await repository.listMessages(conversationId, { limit: 200 });
  if (allMessages.length >= env.MEMORY_SUMMARY_THRESHOLD) {
    const older = allMessages.slice(0, Math.max(0, allMessages.length - env.MEMORY_MAX_MESSAGES));
    patch.summary = buildRollingSummary("", older);
  }

  if (Object.keys(patch).length > 0) {
    await repository.updateConversation(conversationId, patch);
  }

  return { userMsg, assistantMsg };
}
