import { env } from "./env.js";
import { logger } from "../utils/logger.js";

let qdrantClient = null;
let qdrantMode = "local";
let initAttempted = false;

export async function initQdrant() {
  if (initAttempted) {
    return { client: qdrantClient, mode: qdrantMode };
  }
  initAttempted = true;

  if (!env.QDRANT_URL) {
    logger.info("QDRANT_URL not configured; using local vector store fallback");
    return { client: null, mode: "local" };
  }

  try {
    const { QdrantClient } = await import("@qdrant/js-client-rest");
    const client = new QdrantClient({
      url: env.QDRANT_URL,
      ...(env.QDRANT_API_KEY ? { apiKey: env.QDRANT_API_KEY } : {}),
    });

    await client.getCollections();
    qdrantClient = client;
    qdrantMode = "qdrant";
    logger.info("Qdrant vector database connected", { collection: env.QDRANT_COLLECTION });
    return { client: qdrantClient, mode: qdrantMode };
  } catch (error) {
    logger.warn("Qdrant connection failed; falling back to local vector store", { error: error.message });
    qdrantClient = null;
    qdrantMode = "local";
    return { client: null, mode: "local" };
  }
}

export function getQdrantClient() {
  return qdrantClient;
}

export function getQdrantMode() {
  return qdrantMode;
}
