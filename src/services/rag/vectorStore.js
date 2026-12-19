import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { env } from "../../config/env.js";
import { getQdrantClient, getQdrantMode } from "../../config/qdrant.js";
import { logger } from "../../utils/logger.js";

function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom ? dot / denom : 0;
}

function toUuidLike(id) {
  const hex = crypto.createHash("sha256").update(String(id)).digest("hex").slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Vector store abstraction supporting Qdrant (production) and a local JSON file (dev/free fallback).
 */
export class VectorStore {
  constructor(cachePath = env.VECTOR_CACHE_PATH) {
    this.cachePath = path.resolve(cachePath);
    this.records = []; // [{ id, vector, text, metadata }]
    this.dimension = 0;
  }

  getMode() {
    return getQdrantClient() ? "qdrant" : "local";
  }

  hasVectors() {
    return this.records.length > 0 || getQdrantMode() === "qdrant";
  }

  loadLocal() {
    if (!fs.existsSync(this.cachePath)) return false;
    try {
      const raw = JSON.parse(fs.readFileSync(this.cachePath, "utf8"));
      if (Array.isArray(raw?.records) && raw.records.length > 0) {
        this.records = raw.records;
        this.dimension = raw.dimension || raw.records[0].vector?.length || 0;
        return true;
      }
    } catch (error) {
      logger.warn("Failed to load local vector cache", { path: this.cachePath, error: error.message });
    }
    return false;
  }

  saveLocal() {
    const dir = path.dirname(this.cachePath);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      this.cachePath,
      JSON.stringify({
        dimension: this.dimension,
        updatedAt: new Date().toISOString(),
        records: this.records,
      }),
      "utf8"
    );
  }

  async upsert(entries = []) {
    if (!entries.length) return { count: 0, mode: this.getMode() };
    const dimension = entries[0].vector?.length || 0;
    this.dimension = dimension;

    const qdrant = getQdrantClient();
    if (qdrant && dimension > 0) {
      const collections = await qdrant.getCollections();
      const exists = collections.collections?.some((c) => c.name === env.QDRANT_COLLECTION);
      if (!exists) {
        await qdrant.createCollection(env.QDRANT_COLLECTION, {
          vectors: { size: dimension, distance: "Cosine" },
        });
      }

      const batchSize = 64;
      for (let i = 0; i < entries.length; i += batchSize) {
        const batch = entries.slice(i, i + batchSize);
        await qdrant.upsert(env.QDRANT_COLLECTION, {
          wait: true,
          points: batch.map((e) => ({
            id: toUuidLike(e.id),
            vector: e.vector,
            payload: { chunkId: e.id, text: e.text, metadata: e.metadata },
          })),
        });
      }
      logger.info("Upserted vectors to Qdrant", { count: entries.length, collection: env.QDRANT_COLLECTION });
      return { count: entries.length, mode: "qdrant" };
    }

    this.records = entries;
    this.saveLocal();
    return { count: entries.length, mode: "local" };
  }

  async search(queryVector, topK = 10) {
    if (!queryVector || !queryVector.length) return [];

    const qdrant = getQdrantClient();
    if (qdrant) {
      try {
        const hits = await qdrant.search(env.QDRANT_COLLECTION, {
          vector: queryVector,
          limit: topK,
          with_payload: true,
        });
        return hits.map((h) => ({
          chunk: {
            id: h.payload?.chunkId || String(h.id),
            text: h.payload?.text || "",
            metadata: h.payload?.metadata || {},
          },
          score: Number(h.score || 0),
        }));
      } catch (error) {
        logger.warn("Qdrant search failed; falling back to local vectors", { error: error.message });
      }
    }

    if (!this.records.length) return [];
    const scored = [];
    for (const record of this.records) {
      const sim = cosineSimilarity(queryVector, record.vector);
      if (sim > 0) {
        scored.push({
          chunk: { id: record.id, text: record.text, metadata: record.metadata },
          score: sim,
        });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, topK);
  }
}
