
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

import { env } from "../../config/env.js";
import {
  getQdrantClient,
  getQdrantMode,
} from "../../config/qdrant.js";
import { logger } from "../../utils/logger.js";

function cosineSimilarity(a, b) {
  if (
    !Array.isArray(a) ||
    !Array.isArray(b) ||
    a.length !== b.length ||
    a.length === 0
  ) {
    return 0;
  }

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
  const hex = crypto
    .createHash("sha256")
    .update(String(id))
    .digest("hex")
    .slice(0, 32);

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function isValidVector(vector) {
  return (
    Array.isArray(vector) &&
    vector.length > 0 &&
    vector.every(
      (value) => typeof value === "number" && Number.isFinite(value)
    )
  );
}

/**
 * Vector store supporting Qdrant and local JSON storage.
 */
export class VectorStore {
  constructor(cachePath = env.VECTOR_CACHE_PATH) {
    this.cachePath = path.resolve(cachePath);
    this.records = [];
    this.dimension = 0;
  }

  getMode() {
    return getQdrantClient() ? "qdrant" : "local";
  }

  hasVectors() {
    return (
      this.records.length > 0 ||
      getQdrantMode() === "qdrant"
    );
  }

  /**
   * Loads local vector cache after validating its structure
   * and embedding dimensions.
   */
  loadLocal() {
    if (!fs.existsSync(this.cachePath)) {
      return false;
    }

    try {
      const raw = JSON.parse(
        fs.readFileSync(this.cachePath, "utf8")
      );

      if (
        !Array.isArray(raw?.records) ||
        raw.records.length === 0
      ) {
        return false;
      }

      const dimension =
        Number(raw.dimension) ||
        raw.records[0]?.vector?.length ||
        0;

      if (!dimension) {
        logger.warn("Invalid local vector cache dimension");
        return false;
      }

      const validRecords = raw.records.filter((record) => {
        return (
          record &&
          record.id &&
          isValidVector(record.vector) &&
          record.vector.length === dimension &&
          typeof record.text === "string"
        );
      });

      if (validRecords.length === 0) {
        logger.warn("No valid vectors found in local cache");
        return false;
      }

      if (validRecords.length !== raw.records.length) {
        logger.warn("Some invalid vectors were skipped", {
          total: raw.records.length,
          valid: validRecords.length,
        });
      }

      this.records = validRecords;
      this.dimension = dimension;

      return true;
    } catch (error) {
      logger.warn("Failed to load local vector cache", {
        path: this.cachePath,
        error: error.message,
      });

      return false;
    }
  }

  /**
   * Persists vectors to local JSON storage.
   */
  saveLocal() {
    const dir = path.dirname(this.cachePath);

    fs.mkdirSync(dir, { recursive: true });

    fs.writeFileSync(
      this.cachePath,
      JSON.stringify(
        {
          dimension: this.dimension,
          updatedAt: new Date().toISOString(),
          records: this.records,
        },
        null,
        2
      ),
      "utf8"
    );
  }

  /**
   * Validates embedding dimensions before storing vectors.
   */
  validateEntries(entries) {
    if (!Array.isArray(entries) || entries.length === 0) {
      return {
        valid: [],
        dimension: 0,
      };
    }

    const valid = entries.filter(
      (entry) =>
        entry &&
        entry.id &&
        isValidVector(entry.vector) &&
        typeof entry.text === "string"
    );

    if (valid.length === 0) {
      throw new Error("No valid vector entries provided.");
    }

    const dimension = valid[0].vector.length;

    const mismatched = valid.filter(
      (entry) => entry.vector.length !== dimension
    );

    if (mismatched.length > 0) {
      throw new Error(
        "Embedding dimension mismatch in provided entries."
      );
    }

    return {
      valid,
      dimension,
    };
  }

  /**
   * Creates Qdrant collection when missing.
   * Verifies existing collection configuration.
   */
  async ensureQdrantCollection(qdrant, dimension) {
    const collections = await qdrant.getCollections();

    const exists = collections.collections?.some(
      (collection) =>
        collection.name === env.QDRANT_COLLECTION
    );

    if (!exists) {
      await qdrant.createCollection(
        env.QDRANT_COLLECTION,
        {
          vectors: {
            size: dimension,
            distance: "Cosine",
          },
        }
      );

      logger.info("Created Qdrant collection", {
        collection: env.QDRANT_COLLECTION,
        dimension,
      });

      return;
    }

    const collectionInfo = await qdrant.getCollection(
      env.QDRANT_COLLECTION
    );

    const configuredVectors =
      collectionInfo.config?.params?.vectors;

    const existingDimension =
      typeof configuredVectors?.size === "number"
        ? configuredVectors.size
        : null;

    if (
      existingDimension !== null &&
      existingDimension !== dimension
    ) {
      throw new Error(
        `Qdrant dimension mismatch. Existing: ${existingDimension}, new: ${dimension}. Recreate or migrate the collection before indexing.`
      );
    }
  }

  /**
   * Stores vectors in Qdrant or local JSON storage.
   */
  async upsert(entries = []) {
    const { valid, dimension } = this.validateEntries(entries);

    if (valid.length === 0) {
      return {
        count: 0,
        mode: this.getMode(),
      };
    }

    const qdrant = getQdrantClient();

    if (qdrant) {
      await this.ensureQdrantCollection(
        qdrant,
        dimension
      );

      const batchSize = 64;

      for (
        let i = 0;
        i < valid.length;
        i += batchSize
      ) {
        const batch = valid.slice(i, i + batchSize);

        await qdrant.upsert(
          env.QDRANT_COLLECTION,
          {
            wait: true,
            points: batch.map((entry) => ({
              id: toUuidLike(entry.id),
              vector: entry.vector,
              payload: {
                chunkId: entry.id,
                text: entry.text,
                metadata: entry.metadata || {},
              },
            })),
          }
        );
      }

      logger.info("Upserted vectors to Qdrant", {
        count: valid.length,
        collection: env.QDRANT_COLLECTION,
        dimension,
      });

      this.dimension = dimension;

      return {
        count: valid.length,
        mode: "qdrant",
        dimension,
      };
    }

    this.records = valid;
    this.dimension = dimension;

    this.saveLocal();

    logger.info("Saved vectors locally", {
      count: valid.length,
      dimension,
    });

    return {
      count: valid.length,
      mode: "local",
      dimension,
    };
  }

  /**
   * Searches Qdrant first and falls back to local vectors
   * if Qdrant is unavailable or its search fails.
   */
  async search(queryVector, topK = 10) {
    if (!isValidVector(queryVector)) {
      return [];
    }

    const safeTopK = Math.max(
      1,
      Math.floor(Number(topK) || 10)
    );

    if (
      this.dimension > 0 &&
      this.dimension !== queryVector.length
    ) {
      logger.warn("Query embedding dimension mismatch", {
        storedDimension: this.dimension,
        queryDimension: queryVector.length,
      });
    }

    const qdrant = getQdrantClient();

    if (qdrant) {
      try {
        const hits = await qdrant.search(
          env.QDRANT_COLLECTION,
          {
            vector: queryVector,
            limit: safeTopK,
            with_payload: true,
          }
        );

        return hits.map((hit) => ({
          chunk: {
            id: hit.payload?.chunkId || String(hit.id),
            text: hit.payload?.text || "",
            metadata: hit.payload?.metadata || {},
          },
          score: Number(hit.score || 0),
        }));
      } catch (error) {
        logger.warn(
          "Qdrant search failed; checking local vectors",
          {
            error: error.message,
          }
        );
      }
    }

    if (!this.records.length) {
      return [];
    }

    if (
      this.dimension > 0 &&
      queryVector.length !== this.dimension
    ) {
      logger.warn(
        "Local vector search skipped due to dimension mismatch"
      );

      return [];
    }

    const scored = [];

    for (const record of this.records) {
      if (
        !isValidVector(record.vector) ||
        record.vector.length !== queryVector.length
      ) {
        continue;
      }

      const similarity = cosineSimilarity(
        queryVector,
        record.vector
      );

      if (similarity > 0) {
        scored.push({
          chunk: {
            id: record.id,
            text: record.text,
            metadata: record.metadata || {},
          },
          score: similarity,
        });
      }
    }

    scored.sort((a, b) => b.score - a.score);

    return scored.slice(0, safeTopK);
  }
}
