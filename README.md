# Adira – Google Gemini Powered Backend (JavaScript / Node.js)

Production-oriented Node.js + Express backend for **Adira**, an AI-powered RAG chatbot for women's safety in India. Built **100% in JavaScript (ES Modules)** with **Google Gemini (`@google/genai`)** instead of OpenAI, and designed to run locally with graceful fallbacks while you plug in optional cloud services.

## Architecture

```
src/
├── app.js                 # Express app factory (security, routes, Swagger, error handling)
├── server.js              # Bootstrapping & graceful shutdown
├── config/                # Zod env validation + Firebase, Redis, Qdrant, Stripe adapters
├── middleware/            # Request ID, redacted logging, Zod validation, Auth, Rate limit, Timeout, Errors
├── routes/                # /health, /api/chat, /api/conversations, /api/users, /api/subscriptions, /api/rag
├── controllers/           # Thin HTTP layer delegating to services
├── services/
│   ├── geminiService.js   # @google/genai (chat, streaming SSE, embeddings, JSON output, retries, timeouts)
│   ├── rag/               # Section-aware chunker, Okapi BM25, Qdrant/local vector store, hybrid RRF + reranker
│   ├── memoryService.js   # Multi-turn history, sliding window, rolling summarization, follow-up expansion
│   ├── safetyService.js   # Prompt-injection protection, urgency/self-harm detection, grounded prompts
│   ├── cacheService.js    # Redis + LRU in-memory TTL cache with stats & prefix invalidation
│   ├── db/repository.js   # Unified Firestore / in-memory repository mirroring Firestore schema
│   └── stripeService.js   # Subscription plans, checkout, cancel, signature-verified webhooks
├── data/                  # Verified Indian emergency helpline loader
└── utils/                 # AppError, response envelopes, redacted logger, text cleaning/tokenization
```

## Quick Start (Zero Cost Locally)

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Add your free-tier Google Gemini API key from [Google AI Studio](https://aistudio.google.com/) (server-only — never expose via `NEXT_PUBLIC_`):
   ```env
   GEMINI_API_KEY=your_gemini_api_key
   GEMINI_MODEL=gemini-2.5-flash
   GEMINI_EMBEDDING_MODEL=text-embedding-004
   ```
3. Install dependencies and start:
   ```bash
   npm install
   npm run dev
   ```
4. Open:
   - API: `http://localhost:5000`
   - Readiness status: `http://localhost:5000/health/ready`
   - Swagger UI: `http://localhost:5000/api/docs`

> **Note:** Even without `GEMINI_API_KEY`, `QDRANT_URL`, `FIREBASE_*`, `REDIS_URL`, or `STRIPE_*`, the backend starts cleanly using local fallbacks (BM25 retrieval, in-memory repository/LRU cache) so development and tests work out of the box.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start dev server with `--watch` |
| `npm start` | Start production server |
| `npm run ingest` | Generate Gemini embeddings and store in Qdrant or `data/vectors.json` |
| `npm run eval:rag` | Evaluate RAG retrieval (Hit Rate@K, MRR@K, keyword coverage) |
| `npm test` | Run Jest unit + Supertest integration tests |

## Roadmap Implementation Status

| Phase | Feature | Status |
| --- | --- | --- |
| 1 | Project Setup & Modular Backend Architecture | Implemented |
| 2 | Google Gemini API Integration (`@google/genai`) | Implemented |
| 3 | Advanced Hybrid RAG Pipeline (BM25 + Semantic + Qdrant adapter) | Implemented |
| 4 | Conversation Memory & Context Management | Implemented |
| 5 | Firebase Authentication Middleware (`firebase-admin`) | Implemented |
| 6 | Firestore Database Layer + `firestore.rules` + `firestore.indexes.json` | Implemented |
| 7 | Redis Caching, LRU Fallback, Rate Limiting & Timeouts | Implemented |
| 8 | Stripe Payment Gateway & Verified Webhooks | Implemented |
| 9 | AI Safety, Prompt-Injection Defense, Helmet, Zod & Redacted Logging | Implemented |
| 10 | Jest/Supertest Tests, RAG Eval, k6 Script, OpenAPI/Swagger & Postman | Implemented |
| 11 | Next.js Frontend Integration | Connect your Next.js app to `/api/*` (or legacy `POST /`) |
| 12 | GitHub Actions CI, `render.yaml` & Documentation | Implemented |

## Key Endpoints

- `GET /health` · `GET /health/ready` · `GET /health/cache`
- `POST /api/chat` (also aliased on `POST /` returning `{ message, RESULT, sources }`)
- `POST /api/chat/stream` (SSE streaming: `meta`, `token`, `done`)
- `GET /api/chat/resources/emergency` (verified Indian helplines: 112, 181, 1930, 15100, 14416, NCW)
- `GET /api/rag/status` · `GET /api/rag/search?q=...` · `POST /api/rag/reindex`
- `GET/POST /api/conversations` · `GET/PATCH/DELETE /api/conversations/:id`
- `DELETE /api/conversations/:id/messages/:messageId` · `POST /api/conversations/:id/feedback`
- `GET/PATCH/DELETE /api/users/me`
- `GET /api/subscriptions/plans` · `GET /api/subscriptions/me` · `POST /api/subscriptions/checkout` · `POST /api/subscriptions/cancel` · `POST /api/subscriptions/webhook` · `GET /api/subscriptions/premium-resources`

## Testing & Load Testing

```bash
npm test
npm run eval:rag
k6 run load-tests/chat.k6.js
```

## Security Notes

- Keep `.env` and all API keys out of Git (`.gitignore` already excludes `.env` and `.env.*`).
- Never use `NEXT_PUBLIC_` for `GEMINI_API_KEY`, `STRIPE_SECRET_KEY`, or Firebase private keys.
- In production (`NODE_ENV=production`), configure Firebase credentials so `requireAuth` enforces verified Firebase ID tokens on all protected routes.
