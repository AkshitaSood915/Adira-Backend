import { env } from "../config/env.js";
import { generateAnswer, streamAnswer } from "../services/geminiService.js";
import { ragService } from "../services/rag/ragService.js";
import { assessSafety } from "../services/safetyService.js";
import { getConversationContext, expandFollowUpQuery, persistTurn } from "../services/memoryService.js";
import { repository } from "../services/db/repository.js";
import { getEmergencyResources } from "../data/emergencyResources.js";
import { AppError } from "../utils/AppError.js";

function matchGreeting(query) {
  const lower = query.toLowerCase().trim().replace(/[!.,?]+$/g, "");
  if (["bye", "goodbye", "see you"].includes(lower)) return "Goodbye! Stay safe and reach out anytime you need support.";
  if (["thank you", "thankyou", "thanks", "dhanyawad"].includes(lower)) return "You're welcome! I'm here whenever you need information or support.";
  if (["hello", "hi", "hey", "namaste", "satsriyakal"].includes(lower)) {
    return "Namaste! I'm Adira, your women's-safety information assistant for India. How can I help you today?";
  }
  return null;
}

function formatSources(passages = []) {
  return passages.map((p, index) => ({
    index: index + 1,
    id: p.id,
    score: Number((p.score ?? 0).toFixed(4)),
    section: p.metadata?.section || "General",
    source: p.metadata?.source || "combined_text.txt",
    tags: p.metadata?.tags || [],
    text: p.text,
  }));
}

async function prepareChatContext({ req, query, requestedConversationId }) {
  const userId = req.user?.uid || "guest";
  const assessment = assessSafety(query);
  let conversationId = requestedConversationId || null;
  let history = [];
  let summary = "";

  // Persist memory for non-guest users or when conversationId is explicitly supplied
  if (conversationId) {
    const ctx = await getConversationContext(conversationId, userId);
    history = ctx.recentHistory;
    summary = ctx.summary;
  } else if (req.user && !req.user.isGuest && req.body?.createConversation) {
    const conv = await repository.createConversation({ userId, title: "New conversation" });
    conversationId = conv.id;
  }

  const retrievalQuery = expandFollowUpQuery(query, history);
  const retrieval = await ragService.retrieve(retrievalQuery, {
    topK: env.RAG_TOP_K,
    minConfidence: env.RAG_MIN_CONFIDENCE,
  });

  return {
    userId,
    conversationId,
    history,
    summary,
    assessment,
    retrieval,
  };
}

export async function handleChat(req, res, next) {
  try {
    const rawQuery = req.body?.query ?? req.body?.QUERY ?? "";
    const query = String(rawQuery).trim();
    if (!query) {
      return next(AppError.badRequest('No "query" found in request body', undefined, "MISSING_QUERY"));
    }

    const greeting = matchGreeting(query);
    if (greeting) {
      return res.json({
        success: true,
        message: greeting,
        RESULT: greeting,
        sources: [],
        safety: { urgent: false, selfHarmRisk: false, injectionDetected: false, recommendedResources: [] },
        meta: { model: "greeting", usedFallback: false, retrievalMode: "none", cacheHit: false },
      });
    }

    const { userId, conversationId, history, summary, assessment, retrieval } = await prepareChatContext({
      req,
      query,
      requestedConversationId: req.body?.conversationId,
    });

    const generation = await generateAnswer({
      query,
      passages: retrieval.passages,
      history,
      summary,
      lowConfidence: retrieval.lowConfidence,
      assessment,
    });

    const sources = formatSources(retrieval.passages);

    if (conversationId) {
      await persistTurn({
        conversationId,
        userId,
        query,
        answer: generation.text,
        sources,
        metadata: {
          model: generation.model,
          lowConfidence: retrieval.lowConfidence,
          retrievalMode: retrieval.mode,
        },
      });
    }

    // Preserves backwards compatibility with `{ message, RESULT, sources }`
    return res.json({
      success: true,
      message: generation.text,
      RESULT: generation.text,
      conversationId,
      sources,
      safety: {
        urgent: assessment.urgent,
        selfHarmRisk: assessment.selfHarmRisk,
        injectionDetected: assessment.injectionDetected,
        recommendedResources: assessment.recommendedResources,
      },
      meta: {
        model: generation.model,
        usedFallback: generation.usedFallback,
        lowConfidence: retrieval.lowConfidence,
        retrievalMode: retrieval.mode,
        cacheHit: retrieval.cacheHit,
      },
      requestId: res.locals?.requestId,
    });
  } catch (error) {
    return next(error);
  }
}

export async function handleChatStream(req, res, next) {
  try {
    const rawQuery = req.body?.query ?? req.body?.QUERY ?? "";
    const query = String(rawQuery).trim();
    if (!query) {
      return next(AppError.badRequest('No "query" found in request body', undefined, "MISSING_QUERY"));
    }

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    const sendEvent = (event, payload) => {
      res.write(`event: ${event}\n`);
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    const greeting = matchGreeting(query);
    if (greeting) {
      sendEvent("token", { text: greeting });
      sendEvent("done", { message: greeting, sources: [] });
      return res.end();
    }

    const { userId, conversationId, history, summary, assessment, retrieval } = await prepareChatContext({
      req,
      query,
      requestedConversationId: req.body?.conversationId,
    });

    const sources = formatSources(retrieval.passages);
    sendEvent("meta", {
      conversationId,
      sources,
      lowConfidence: retrieval.lowConfidence,
      retrievalMode: retrieval.mode,
      safety: {
        urgent: assessment.urgent,
        selfHarmRisk: assessment.selfHarmRisk,
        recommendedResources: assessment.recommendedResources,
      },
    });

    let fullText = "";
    for await (const chunk of streamAnswer({
      query,
      passages: retrieval.passages,
      history,
      summary,
      lowConfidence: retrieval.lowConfidence,
      assessment,
    })) {
      fullText += chunk;
      sendEvent("token", { text: chunk });
    }

    if (conversationId) {
      await persistTurn({
        conversationId,
        userId,
        query,
        answer: fullText,
        sources,
        metadata: { streamed: true, retrievalMode: retrieval.mode, lowConfidence: retrieval.lowConfidence },
      });
    }

    sendEvent("done", { message: fullText, conversationId });
    return res.end();
  } catch (error) {
    if (!res.headersSent) return next(error);
    res.write(`event: error\ndata: ${JSON.stringify({ message: error.message })}\n\n`);
    return res.end();
  }
}

export function listEmergencyResources(_req, res) {
  return res.json({
    success: true,
    data: getEmergencyResources(),
    requestId: res.locals?.requestId,
  });
}
