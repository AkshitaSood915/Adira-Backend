
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

import { env } from "../../config/env.js";
import { chunkDocument } from "./chunker.js";
import { BM25Index } from "./bm25.js";
import { VectorStore } from "./vectorStore.js";
import {
  embedBatch,
  embedText,
  isGeminiConfigured,
} from "../geminiService.js";
import { cacheService } from "../cacheService.js";
import { tokenize } from "../../utils/text.js";
import { logger } from "../../utils/logger.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA_PATH = path.resolve(
  __dirname,
  "../../../data/combined_text.txt"
);

const RRF_K = 60;

function hashQuery(text) {
  return crypto
    .createHash("sha256")
    .update(String(text).toLowerCase().trim())
    .digest("hex")
    .slice(0, 16);
}

/**
 * Reranks retrieved candidates using:
 * 1. RRF retrieval score
 * 2. Query term coverage
 * 3. Section heading relevance
 */
function rerankCandidates(query, candidates) {
  const qTokens = new Set(tokenize(query));

  if (!qTokens.size) {
    return candidates;
  }

  return candidates
    .map((item) => {
      const textTokens = new Set(tokenize(item.chunk.text));
      const sectionTokens = new Set(
        tokenize(item.chunk.metadata?.section || "")
      );

      let matches = 0;
      let sectionMatches = 0;

      for (const token of qTokens) {
        if (textTokens.has(token)) matches += 1;
        if (sectionTokens.has(token)) sectionMatches += 1;
      }

      const coverage = matches / qTokens.size;

      const sectionBoost = Math.min(
        0.15,
        (sectionMatches / qTokens.size) * 0.15
      );

      const rerankScore =
        item.score * 0.65 +
        coverage * 0.25 +
        sectionBoost;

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
      semanticEnabled:
        isGeminiConfigured() && this.vectorStore.hasVectors(),
      lastIndexedAt: this.lastIndexedAt,
    };
  }

  /**
   * Generates and stores Gemini embeddings for knowledge base chunks.
   */
  async indexEmbeddings({ limit = undefined } = {}) {
    this.ensureInitialized();

    if (!isGeminiConfigured()) {
      return {
        ok: false,
        reason:
          "GEMINI_API_KEY is not configured; using BM25 keyword retrieval only.",
        chunkCount: this.chunks.length,
      };
    }

    const targets =
      typeof limit === "number"
        ? this.chunks.slice(0, Math.max(0, limit))
        : this.chunks;

    if (targets.length === 0) {
      return {
        ok: true,
        chunkCount: 0,
        indexedCount: 0,
      };
    }

    const vectors = await embedBatch(
      targets.map(
        (chunk) => `${chunk.metadata.section}\n${chunk.text}`
      ),
      { taskType: "RETRIEVAL_DOCUMENT" }
    );

    const entries = [];

    for (let i = 0; i < targets.length; i += 1) {
      if (vectors[i]?.length) {
        entries.push({
          id: targets[i].id,
          vector: vectors[i],
          text: targets[i].text,
          metadata: targets[i].metadata,
        });
      }
    }

    if (entries.length === 0) {
      return {
        ok: false,
        reason: "No valid embeddings were generated.",
        chunkCount: targets.length,
      };
    }

    const result = await this.vectorStore.upsert(entries);

    await cacheService.invalidatePrefix("adira:rag:");

    this.lastIndexedAt = new Date().toISOString();

    return {
      ok: true,
      ...result,
      chunkCount: targets.length,
    };
  }

  /**
   * Hybrid retrieval using:
   * - BM25 keyword search
   * - Gemini semantic search
   * - Reciprocal Rank Fusion
   * - Lexical and section-based reranking
   */
  async retrieve(
    query,
    {
      topK = env.RAG_TOP_K,
      minConfidence = env.RAG_MIN_CONFIDENCE,
      useCache = true,
    } = {}
  ) {
    this.ensureInitialized();

    const cleaned = String(query || "").trim();

    if (!cleaned) {
      return {
        passages: [],
        lowConfidence: true,
        mode: "empty",
        cacheHit: false,
      };
    }

    const safeTopK = Math.max(1, Math.floor(Number(topK) || 1));
    const safeMinConfidence = Math.min(
      1,
      Math.max(0, Number(minConfidence) || 0)
    );

    const cacheKey = cacheService.buildKey(
      "rag",
      `${hashQuery(cleaned)}:k${safeTopK}:c${safeMinConfidence}`
    );

    if (useCache) {
      const cached = await cacheService.get(cacheKey);

      if (cached) {
        return {
          ...cached,
          cacheHit: true,
        };
      }
    }

    const poolSize = Math.max(safeTopK * 3, 12);

    // Step 1: Keyword retrieval using BM25.
    const bm25Hits = this.bm25.search(cleaned, poolSize);

    // Step 2: Semantic retrieval using Gemini embeddings.
    let vectorHits = [];
    let mode = "bm25";

    if (isGeminiConfigured() && this.vectorStore.hasVectors()) {
      try {
        const embCacheKey = cacheService.buildKey(
          "embed",
          hashQuery(cleaned)
        );

        let queryVector = await cacheService.get(embCacheKey);

        if (!queryVector) {
          queryVector = await embedText(cleaned, {
            taskType: "RETRIEVAL_QUERY",
          });

          if (queryVector?.length) {
            await cacheService.set(
              embCacheKey,
              queryVector,
              env.EMBEDDING_CACHE_TTL_SECONDS
            );
          }
        }

        if (queryVector?.length) {
          vectorHits = await this.vectorStore.search(
            queryVector,
            poolSize
          );

          if (vectorHits.length > 0) {
            mode = `hybrid-bm25+${this.vectorStore.getMode()}`;
          }
        }
      } catch (error) {
        logger.warn(
          "Semantic retrieval failed; continuing with BM25",
          { error: error.message }
        );
      }
    }

    // Step 3: Reciprocal Rank Fusion.
    const merged = new Map();

    const alpha = Math.min(
      1,
      Math.max(0, Number(env.RAG_HYBRID_ALPHA) || 0)
    );

    bm25Hits.forEach((hit, rank) => {
      const id = hit.chunk.id;

      const entry = merged.get(id) || {
        chunk: hit.chunk,
        bm25: 0,
        semantic: 0,
        rrf: 0,
      };

      entry.bm25 = hit.score;

      entry.rrf +=
        (vectorHits.length > 0 ? 1 - alpha : 1) /
        (RRF_K + rank + 1);

      merged.set(id, entry);
    });

    vectorHits.forEach((hit, rank) => {
      const id = hit.chunk.id;

      const entry = merged.get(id) || {
        chunk: hit.chunk,
        bm25: 0,
        semantic: 0,
        rrf: 0,
      };

      entry.semantic = hit.score;

      entry.rrf += alpha / (RRF_K + rank + 1);

      merged.set(id, entry);
    });

    // Step 4: Normalize RRF scores.
    const maxPossibleRrf = 1 / (RRF_K + 1);

    const candidates = Array.from(merged.values()).map((entry) => {
      const rrfScore = Math.min(
        1,
        entry.rrf / maxPossibleRrf
      );

      return {
        chunk: entry.chunk,
        bm25Score: Number(entry.bm25.toFixed(4)),
        semanticScore: Number(entry.semantic.toFixed(4)),
        rrfScore: Number(rrfScore.toFixed(4)),
        score: Number(rrfScore.toFixed(4)),
      };
    });

    // Step 5: Rerank candidates.
    const reranked = rerankCandidates(cleaned, candidates);

    // Step 6: Apply confidence threshold and return top results.
    const filtered = reranked
      .filter((item) => item.score >= safeMinConfidence)
      .slice(0, safeTopK)
      .map((item) => ({
        id: item.chunk.id,
        text: item.chunk.text,
        score: item.score,
        bm25Score: item.bm25Score,
        semanticScore: item.semanticScore,
        rrfScore: item.rrfScore,
        coverage: item.coverage,
        metadata: item.chunk.metadata,
      }));

    const result = {
      passages: filtered,
      lowConfidence:
        filtered.length === 0 ||
        (
          filtered[0].score < Math.max(safeMinConfidence, 0.25) &&
          (filtered[0].coverage ?? 0) < 0.25
        ),
      mode,
      totalCandidates: candidates.length,
    };

    if (useCache) {
      await cacheService.set(
        cacheKey,
        result,
        env.CACHE_TTL_SECONDS
      );
    }

    return {
      ...result,
      cacheHit: false,
    };
  }
}

export const ragService = new RagService();
