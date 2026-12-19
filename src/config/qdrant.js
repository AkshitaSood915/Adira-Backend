
import { env } from "./env.js";
import { logger } from "../utils/logger.js";

let qdrantClient = null;
let qdrantMode = "local";
let initAttempted = false;
let initializationPromise = null;

const CONNECTION_TIMEOUT_MS = 10000;

export async function initQdrant() {
  if (qdrantClient) {
    return {
      client: qdrantClient,
      mode: qdrantMode,
    };
  }

  if (initializationPromise) {
    return initializationPromise;
  }

  if (!env.QDRANT_URL) {
    initAttempted = true;
    qdrantMode = "local";

    logger.info(
      "QDRANT_URL not configured; using local vector store fallback"
    );

    return {
      client: null,
      mode: "local",
    };
  }

  initializationPromise = (async () => {
    try {
      const { QdrantClient } = await import(
        "@qdrant/js-client-rest"
      );

      const client = new QdrantClient({
        url: env.QDRANT_URL,
        ...(env.QDRANT_API_KEY
          ? { apiKey: env.QDRANT_API_KEY }
          : {}),
        timeout: CONNECTION_TIMEOUT_MS,
      });

      await client.getCollections();

      qdrantClient = client;
      qdrantMode = "qdrant";
      initAttempted = true;

      logger.info("Qdrant vector database connected", {
        collection: env.QDRANT_COLLECTION,
      });

      return {
        client: qdrantClient,
        mode: qdrantMode,
      };
    } catch (error) {
      qdrantClient = null;
      qdrantMode = "local";
      initAttempted = false;

      logger.warn(
        "Qdrant connection failed; using local vector store",
        {
          error: error.message,
        }
      );

      return {
        client: null,
        mode: "local",
      };
    } finally {
      initializationPromise = null;
    }
  })();

  return initializationPromise;
}

export function getQdrantClient() {
  return qdrantClient;
}

export function getQdrantMode() {
  return qdrantMode;
}

export function isQdrantInitialized() {
  return initAttempted && qdrantMode === "qdrant";
}
