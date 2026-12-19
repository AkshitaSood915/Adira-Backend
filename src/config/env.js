import "dotenv/config";
import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(5000),
  CLIENT_ORIGIN: z.string().default("http://localhost:3000"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error", "silent"]).optional(),
  REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().default(30000),

  // Google Gemini (Phase 2)
  GEMINI_API_KEY: z.string().optional().default(""),
  GEMINI_MODEL: z.string().default("gemini-2.5-flash"),
  GEMINI_EMBEDDING_MODEL: z.string().default("text-embedding-004"),
  GEMINI_TIMEOUT_MS: z.coerce.number().int().positive().default(20000),
  GEMINI_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),

  // RAG & Qdrant (Phase 3)
  RAG_TOP_K: z.coerce.number().int().min(1).max(20).default(5),
  RAG_MIN_CONFIDENCE: z.coerce.number().min(0).max(1).default(0.18),
  RAG_HYBRID_ALPHA: z.coerce.number().min(0).max(1).default(0.6),
  RAG_CHUNK_WORDS: z.coerce.number().int().min(50).max(500).default(180),
  RAG_CHUNK_OVERLAP: z.coerce.number().int().min(0).max(150).default(35),
  QDRANT_URL: z.string().optional().default(""),
  QDRANT_API_KEY: z.string().optional().default(""),
  QDRANT_COLLECTION: z.string().default("adira_knowledge_base"),
  VECTOR_CACHE_PATH: z.string().default("./data/vectors.json"),

  // Conversation Memory (Phase 4)
  MEMORY_MAX_MESSAGES: z.coerce.number().int().min(2).max(40).default(10),
  MEMORY_SUMMARY_THRESHOLD: z.coerce.number().int().min(4).max(100).default(12),

  // Firebase Auth & Firestore (Phases 5 & 6)
  FIREBASE_PROJECT_ID: z.string().optional().default(""),
  FIREBASE_CLIENT_EMAIL: z.string().optional().default(""),
  FIREBASE_PRIVATE_KEY: z.string().optional().default(""),
  FIREBASE_SERVICE_ACCOUNT_JSON: z.string().optional().default(""),
  AUTH_REQUIRED: z
    .string()
    .optional()
    .default("false")
    .transform((v) => v === "true" || v === "1"),
  ADMIN_UIDS: z.string().optional().default(""),

  // Redis Caching & Rate Limiting (Phase 7)
  REDIS_URL: z.string().optional().default(""),
  CACHE_TTL_SECONDS: z.coerce.number().int().positive().default(600),
  EMBEDDING_CACHE_TTL_SECONDS: z.coerce.number().int().positive().default(86400),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(60),
  CHAT_RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().positive().default(20),

  // Stripe Payments (Phase 8)
  STRIPE_SECRET_KEY: z.string().optional().default(""),
  STRIPE_WEBHOOK_SECRET: z.string().optional().default(""),
  STRIPE_PREMIUM_PRICE_ID: z.string().optional().default(""),
  STRIPE_SUCCESS_URL: z.string().default("http://localhost:3000/subscription/success"),
  STRIPE_CANCEL_URL: z.string().default("http://localhost:3000/subscription/cancel"),
});

export function loadEnv(overrides = {}) {
  const merged = { ...process.env, ...overrides };
  const parsed = envSchema.safeParse(merged);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }

  const data = parsed.data;
  return {
    ...data,
    allowedOrigins: data.CLIENT_ORIGIN.split(",")
      .map((o) => o.trim())
      .filter(Boolean),
    adminUids: new Set(
      data.ADMIN_UIDS.split(",")
        .map((id) => id.trim())
        .filter(Boolean)
    ),
    isProduction: data.NODE_ENV === "production",
    isTest: data.NODE_ENV === "test",
  };
}

export const env = loadEnv();
