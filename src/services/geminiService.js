
import { GoogleGenAI } from "@google/genai";
import { env } from "../config/env.js";
import { AppError } from "../utils/AppError.js";
import { logger } from "../utils/logger.js";
import {
  ADIRA_SYSTEM_INSTRUCTION,
  assessSafety,
  buildGroundedUserPrompt,
  buildUrgencyBanner,
} from "./safetyService.js";

let defaultClient = null;

function getClient(overrideClient) {
  if (overrideClient) return overrideClient;

  if (!env.GEMINI_API_KEY) return null;

  if (!defaultClient) {
    defaultClient = new GoogleGenAI({
      apiKey: env.GEMINI_API_KEY,
    });
  }

  return defaultClient;
}

export function isGeminiConfigured() {
  return Boolean(env.GEMINI_API_KEY);
}

function isRetryableError(err) {
  const status = err?.status || err?.statusCode || err?.code;

  if ([429, 500, 502, 503, 504].includes(Number(status))) {
    return true;
  }

  const msg = String(err?.message || "").toLowerCase();

  return (
    msg.includes("rate limit") ||
    msg.includes("resource exhausted") ||
    msg.includes("overloaded") ||
    msg.includes("temporarily unavailable") ||
    msg.includes("timeout") ||
    msg.includes("econnreset")
  );
}

async function withTimeoutAndRetry(
  fn,
  {
    timeoutMs = env.GEMINI_TIMEOUT_MS,
    maxRetries = env.GEMINI_MAX_RETRIES,
    label = "gemini",
  } = {}
) {
  let attempt = 0;
  let lastError;

  while (attempt <= maxRetries) {
    let timer;

    try {
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => {
          reject(
            AppError.timeout(
              `Gemini request (${label}) timed out after ${timeoutMs}ms`,
              "GEMINI_TIMEOUT"
            )
          );
        }, timeoutMs);

        timer.unref?.();
      });

      const result = await Promise.race([
        fn(),
        timeoutPromise,
      ]);

      clearTimeout(timer);
      return result;

    } catch (error) {
      clearTimeout(timer);
      lastError = error;

      if (attempt >= maxRetries || !isRetryableError(error)) {
        break;
      }

      const delayMs =
        300 * Math.pow(2, attempt) +
        Math.floor(Math.random() * 150);

      logger.warn("Retrying Gemini API call", {
        label,
        attempt: attempt + 1,
        delayMs,
        error: error.message,
      });

      await new Promise((resolve) =>
        setTimeout(resolve, delayMs)
      );

      attempt += 1;
    }
  }

  const status = Number(
    lastError?.status || lastError?.statusCode
  );

  if (status === 429) {
    throw AppError.tooManyRequests(
      "Gemini API rate limit reached. Please try again shortly.",
      "GEMINI_RATE_LIMITED"
    );
  }

  if (lastError instanceof AppError) {
    throw lastError;
  }

  throw AppError.serviceUnavailable(
    `Gemini AI service error: ${lastError?.message || "Unknown error"
    }`,
    "GEMINI_ERROR"
  );
}

function buildFallbackAnswer({
  passages,
  assessment,
  lowConfidence,
}) {
  const banner = buildUrgencyBanner(assessment);

  if (!passages.length || lowConfidence) {
    return (
      banner +
      "I could not find sufficiently relevant verified passages in the knowledge base to answer this confidently. " +
      "Note: Gemini API generation is currently unavailable (GEMINI_API_KEY not configured), so this reply uses fallback retrieval only. " +
      "For legal advice or urgent assistance in India, please contact 112 (Emergency), 181 (Women Helpline), or 15100 (Free Legal Aid)."
    );
  }

  const snippet = passages
    .slice(0, 2)
    .map(
      (passage, index) =>
        `[Source ${index + 1}] ${passage.text.trim()}`
    )
    .join("\n\n");

  return (
    banner +
    "Based on the verified Adira knowledge base (offline retrieval fallback — add GEMINI_API_KEY to enable full Gemini AI synthesis):\n\n" +
    snippet
  );
}

/**
 * Generates a grounded, safety-aware answer using Gemini.
 */
export async function generateAnswer({
  query,
  passages = [],
  history = [],
  summary = "",
  lowConfidence = false,
  assessment = null,
  temperature = 0.2,
  client = null,
} = {}) {
  const safety = assessment || assessSafety(query);
  const ai = getClient(client);

  if (!ai) {
    return {
      text: buildFallbackAnswer({
        passages,
        assessment: safety,
        lowConfidence,
      }),
      model: "retrieval-fallback",
      usedFallback: true,
      usage: null,
    };
  }

  const userPrompt = buildGroundedUserPrompt({
    query,
    passages,
    history,
    summary,
  });

  const response = await withTimeoutAndRetry(
    () =>
      ai.models.generateContent({
        model: env.GEMINI_MODEL,
        contents: [
          {
            role: "user",
            parts: [{ text: userPrompt }],
          },
        ],
        config: {
          systemInstruction: ADIRA_SYSTEM_INSTRUCTION,
          temperature,
          maxOutputTokens: 900,
        },
      }),
    {
      label: "generateAnswer",
    }
  );

  let text = (response?.text || "").trim();

  if (!text) {
    text = buildFallbackAnswer({
      passages,
      assessment: safety,
      lowConfidence,
    });
  }

  const banner = buildUrgencyBanner(safety);

  if (banner && !text.includes("112")) {
    text = banner + text;
  }

  return {
    text,
    model: env.GEMINI_MODEL,
    usedFallback: !response?.text?.trim(),
    usage: response?.usageMetadata || null,
  };
}

/**
 * Streams text chunks from Gemini.
 */
export async function* streamAnswer({
  query,
  passages = [],
  history = [],
  summary = "",
  lowConfidence = false,
  assessment = null,
  temperature = 0.2,
  client = null,
} = {}) {
  const safety = assessment || assessSafety(query);
  const ai = getClient(client);

  if (!ai) {
    const fallback = buildFallbackAnswer({
      passages,
      assessment: safety,
      lowConfidence,
    });

    const parts = fallback.match(/.{1,120}(\s|$)/g) || [
      fallback,
    ];

    for (const part of parts) {
      yield part;
    }

    return;
  }

  const banner = buildUrgencyBanner(safety);

  if (banner) {
    yield banner;
  }

  const userPrompt = buildGroundedUserPrompt({
    query,
    passages,
    history,
    summary,
  });

  const stream = await withTimeoutAndRetry(
    () =>
      ai.models.generateContentStream({
        model: env.GEMINI_MODEL,
        contents: [
          {
            role: "user",
            parts: [{ text: userPrompt }],
          },
        ],
        config: {
          systemInstruction: ADIRA_SYSTEM_INSTRUCTION,
          temperature,
          maxOutputTokens: 900,
        },
      }),
    {
      label: "streamAnswer",
    }
  );

  for await (const chunk of stream) {
    const piece = chunk?.text || "";

    if (piece) {
      yield piece;
    }
  }
}

/**
 * Generates and validates structured JSON output.
 */
export async function generateStructuredJson({
  prompt,
  systemInstruction = ADIRA_SYSTEM_INSTRUCTION,
  client = null,
} = {}) {
  const ai = getClient(client);

  if (!ai) {
    return null;
  }

  const response = await withTimeoutAndRetry(
    () =>
      ai.models.generateContent({
        model: env.GEMINI_MODEL,
        contents: [
          {
            role: "user",
            parts: [{ text: prompt }],
          },
        ],
        config: {
          systemInstruction,
          responseMimeType: "application/json",
          temperature: 0.1,
        },
      }),
    {
      label: "generateStructuredJson",
    }
  );

  const raw = (response?.text || "").trim();

  if (!raw) {
    logger.warn(
      "Gemini returned an empty structured response"
    );

    return null;
  }

  try {
    const parsed = JSON.parse(raw);

    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      throw new Error("Expected a JSON object");
    }

    return parsed;

  } catch (error) {
    logger.error("Invalid JSON returned by Gemini", {
      error: error.message,
    });

    throw AppError.serviceUnavailable(
      "Gemini returned an invalid structured response",
      "GEMINI_INVALID_JSON"
    );
  }
}

/**
 * Generates an embedding vector using Gemini.
 */
export async function embedText(
  text,
  {
    client = null,
    taskType = "RETRIEVAL_QUERY",
  } = {}
) {
  const ai = getClient(client);

  if (!ai) {
    return null;
  }

  const trimmed = String(text || "").trim();

  if (!trimmed) {
    return null;
  }

  const response = await withTimeoutAndRetry(
    () =>
      ai.models.embedContent({
        model: env.GEMINI_EMBEDDING_MODEL,
        contents: trimmed,
        config: {
          taskType,
        },
      }),
    {
      label: "embedText",
    }
  );

  const values =
    response?.embedding?.values ||
    response?.embeddings?.[0]?.values ||
    null;

  return Array.isArray(values) && values.length
    ? values
    : null;
}

/**
 * Batch-embeds texts sequentially.
 */
export async function embedBatch(
  texts = [],
  {
    client = null,
    taskType = "RETRIEVAL_DOCUMENT",
    delayMs = 80,
  } = {}
) {
  const ai = getClient(client);

  if (!ai) {
    return [];
  }

  const vectors = [];

  for (let i = 0; i < texts.length; i += 1) {
    const vector = await embedText(texts[i], {
      client: ai,
      taskType,
    });

    vectors.push(vector);

    if (delayMs > 0 && i < texts.length - 1) {
      await new Promise((resolve) =>
        setTimeout(resolve, delayMs)
      );
    }
  }

  return vectors;
}
