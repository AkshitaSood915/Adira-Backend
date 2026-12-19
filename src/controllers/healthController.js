import { getFirebaseMode } from "../config/firebase.js";
import { getRedisMode } from "../config/redis.js";
import { getQdrantMode } from "../config/qdrant.js";
import { isStripeConfigured } from "../config/stripe.js";
import { isGeminiConfigured } from "../services/geminiService.js";
import { cacheService } from "../services/cacheService.js";
import { repository } from "../services/db/repository.js";
import { ragService } from "../services/rag/ragService.js";
import { sendSuccess } from "../utils/response.js";

export function rootInfo(_req, res) {
  return res.json({
    message: "Adira Node.js backend is running",
    runtime: "nodejs",
    aiProvider: "google-gemini",
    docs: "/api/docs",
    health: "/health/ready",
  });
}

export function liveness(_req, res) {
  return res.json({
    ok: true,
    uptimeSeconds: Math.floor(process.uptime()),
  });
}

export function readiness(_req, res) {
  const data = {
    ok: true,
    uptimeSeconds: Math.floor(process.uptime()),
    services: {
      gemini: { configured: isGeminiConfigured(), mode: isGeminiConfigured() ? "live" : "retrieval-fallback" },
      rag: ragService.getStatus(),
      database: { mode: repository.getMode() },
      auth: { mode: getFirebaseMode() },
      cache: { mode: getRedisMode(), stats: cacheService.getStats() },
      vectorDb: { mode: getQdrantMode() },
      stripe: { configured: isStripeConfigured() },
    },
  };
  return sendSuccess(res, data, { message: "Service readiness check" });
}

export function cacheMetrics(_req, res) {
  return sendSuccess(res, cacheService.getStats(), { message: "Cache metrics" });
}
