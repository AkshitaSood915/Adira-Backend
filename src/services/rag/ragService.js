import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { env } from "../../config/env.js";
import { chunkDocument } from "./chunker.js";
import { BM25Index } from "./bm25.js";
import { VectorStore } from "./vectorStore.js";
import { embedBatch, embedText, isGeminiConfigured } from "../geminiService.js";
import { cacheService } from "../cacheService.js";
import { tokenize } from "../../utils/text.js";
import { logger } from "../../utils/logger.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA_PATH = path.resolve(__dirname, "../../../data/combined_text.txt");

const RRF_K = 60;

function hashQuery(text) {
  return crypto.createHash("sha256").update(String(text).toLowerCase().trim()).digest("hex").slice(0, 16);
}

/**
 * Lightweight lexical + title overlap reranker combining fused retrieval score
 * with exact term coverage and section heading affinity.
 */
function rerankCandidates(query, candidates) {
  const qTokens = new Set(tokenize(query));
  if (!qTokens.size) return candidates;

  return candidates
    .map((item) => {
      const textTokens = new Set(tokenize(item.chunk.text));
      const sectionTokens = new Set(tokenize(item.chunk.metadata?.section || ""));
      let matches = 0;
      let sectionMatches = 0;
      for (const token of qTokens) {
        if (textTokens.has(token)) matches += 1;
        if (sectionTokens.has(token)) sectionMatches += 1;
      }
      const coverage = matches / qTokens.size;
      const sectionBoost = Math.min(0.15, (sectionMatches / qTokens.size) * 0.15);
      const rerankScore = item.score * 0.65 + coverage * 0.25 + sectionBoost;

      return {
        ...item,
        score: Number(Math.min(1, rerankScore).toFixed(4)),
        coverage: Number(coverage.toFixed(3)),
      };
    })
    .sort((a, b) => b.score - a.score);
}

class RagService {
  constructor() {
    this.chunks = [];
    this.bm25 = new BM25Index([]);
    this.vectorStore = new VectorStore();
    this.initialized = false;
    this.dataPath = DEFAULT_DATA_PATH;
    this.lastIndexedAt = null;
  }

  init({ dataPath = DEFAULT_DATA_PATH } = {}) {
    this.dataPath = dataPath;
    if (!fs.existsSync(dataPath)) {
      logger.warn("Knowledge base file not found", { dataPath });
      this.chunks = [];
      this.bm25 = new BM25Index([]);
      this.initialized = true;
      return this.getStatus();
    }

    const raw = fs.readFileSync(dataPath, "utf8");
    this.chunks = chunkDocument(raw, {
      source: path.basename(dataPath),
      maxWords: env.RAG_CHUNK_WORDS,
      overlap: env.RAG_CHUNK_OVERLAP,
    });
    this.bm25 = new BM25Index(this.chunks);
    const loadedLocal = this.vectorStore.loadLocal();
    this.initialized = true;
    this.lastIndexedAt = new Date().toISOString();

    logger.info("RAG knowledge base initialized", {
      chunks: this.chunks.length,
      vectorMode: this.vectorStore.getMode(),
      localVectorsLoaded: loadedLocal,
    });
    return this.getStatus();
  }

  ensureInitialized() {
    if (!this.initialized) {
      this.init();
    }
  }

  getStatus() {
    return {
      initialized: this.initialized,
      chunkCount: this.chunks.length,
      vectorCount: this.vectorStore.records.length,
      vectorMode: this.vectorStore.getMode(),
      semanticEnabled: isGeminiConfigured() && this.vectorStore.hasVectors(),
      lastIndexedAt: this.lastIndexedAt,
    };
  }

  /**
   * Builds and stores Gemini embeddings for all chunks (writes to Qdrant or local JSON cache).
   */
  async indexEmbeddings({ limit = undefined } = {}) {
    this.ensureInitialized();
    if (!isGeminiConfigured()) {
      return {
        ok: false,
        reason: "GEMINI_API_KEY is not configured; using BM25 keyword retrieval only.",
        chunkCount: this.chunks.length,
      };
    }

    const targets = typeof limit === "number" ? this.chunks.slice(0, limit) : this.chunks;
    const vectors = await embedBatch(
      targets.map((c) => `${c.metadata.section}\n${c.text}`),
      { taskType: "RETRIEVAL_DOCUMENT" }
    );

    const entries = [];
    for (let i = 0; i < targets.length; i += 1) {
      if (vectors[i]) {
        entries.push({
          id: targets[i].id,
          vector: vectors[i],
          text: targets[i].text,
          metadata: targets[i].metadata,
        });
      }
    }

    const result = await this.vectorStore.upsert(entries);
    await cacheService.invalidatePrefix("adira:rag:");
    this.lastIndexedAt = new Date().toISOString();
    return { ok: true, ...result, chunkCount: targets.length };
  }

  /**
   * Hybrid retrieval: combines Okapi BM25 + semantic vector search via Reciprocal Rank Fusion,
   * reranks top candidates, applies confidence threshold, and caches results.
   */
  async retrieve(query, { topK = env.RAG_TOP_K, minConfidence = env.RAG_MIN_CONFIDENCE, useCache = true } = {}) {
    this.ensureInitialized();
    const cleaned = String(query || "").trim();
    if (!cleaned) {
      return { passages: [], lowConfidence: true, mode: "empty", cacheHit: false };
    }

    const cacheKey = cacheService.buildKey("rag", `${hashQuery(cleaned)}:k${topK}:c${minConfidence}`);
    if (useCache) {
      const cached = await cacheService.get(cacheKey);
      if (cached) {
        return { ...cached, cacheHit: true };
      }
    }

    const poolSize = Math.max(topK * 3, 12);
    const bm25Hits = this.bm25.search(cleaned, poolSize);

    let vectorHits = [];
    let mode = "bm25";

    if (isGeminiConfigured() && this.vectorStore.hasVectors()) {
      try {
        const embCacheKey = cacheService.buildKey("embed", hashQuery(cleaned));
        let queryVector = await cacheService.get(embCacheKey);
        if (!queryVector) {
          queryVector = await embedText(cleaned, { taskType: "RETRIEVAL_QUERY" });
          if (queryVector) {
            await cacheService.set(embCacheKey, queryVector, env.EMBEDDING_CACHE_TTL_SECONDS);
          }
        }
        if (queryVector) {
          vectorHits = await this.vectorStore.search(queryVector, poolSize);
          if (vectorHits.length > 0) {
            mode = `hybrid-bm25+${this.vectorStore.getMode()}`;
          }
        }
      } catch (error) {
        logger.warn("Semantic retrieval failed; continuing with BM25", { error: error.message });
      }
    }

    // Reciprocal Rank Fusion (RRF) + weighted normalized score blending
    const merged = new Map();
    const alpha = env.RAG_HYBRID_ALPHA;

    bm25Hits.forEach((hit, rank) => {
      const id = hit.chunk.id;
      const entry = merged.get(id) || { chunk: hit.chunk, bm25: 0, semantic: 0, rrf: 0 };
      entry.bm25 = hit.score;
      entry.rrf += (1 - (vectorHits.length ? alpha : 0)) / (RRF_K + rank + 1);
      merged.set(id, entry);
    });

    vectorHits.forEach((hit, rank) => {
      const id = hit.chunk.id;
      const entry = merged.get(id) || { chunk: hit.chunk, bm25: 0, semantic: 0, rrf: 0 };
      entry.semantic = hit.score;
      entry.rrf += alpha / (RRF_K + rank + 1);
      merged.set(id, entry);
    });

    const candidates = Array.from(merged.values()).map((entry) => {
      const blended = vectorHits.length
        ? alpha * entry.semantic + (1 - alpha) * entry.bm25
        : entry.bm25;
      return {
        chunk: entry.chunk,
        bm25Score: Number(entry.bm25.toFixed(4)),
        semanticScore: Number(entry.semantic.toFixed(4)),
        score: Number(blended.toFixed(4)),
      };
    });

    const reranked = rerankCandidates(cleaned, candidates);
    const filtered = reranked
      .filter((item) => item.score >= minConfidence)
      .slice(0, topK)
      .map((item) => ({
        id: item.chunk.id,
        text: item.chunk.text,
        score: item.score,
        bm25Score: item.bm25Score,
        semanticScore: item.semanticScore,
        coverage: item.coverage,
        metadata: item.chunk.metadata,
      }));

    const result = {
      passages: filtered,
      lowConfidence: filtered.length === 0 || (filtered[0].score < Math.max(minConfidence, 0.25) && (filtered[0].coverage ?? 0) < 0.25),
      mode,
      totalCandidates: candidates.length,
    };

    if (useCache) {
      await cacheService.set(cacheKey, result, env.CACHE_TTL_SECONDS);
    }

    return { ...result, cacheHit: false };
  }
}

export const ragService = new RagService();
