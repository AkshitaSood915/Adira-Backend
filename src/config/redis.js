import { env } from "./env.js";
import { logger } from "../utils/logger.js";

let redisClient = null;
let redisReady = false;
let initAttempted = false;

export async function initRedis() {
  if (initAttempted) {
    return { client: redisReady ? redisClient : null, mode: redisReady ? "redis" : "memory" };
  }
  initAttempted = true;

  if (!env.REDIS_URL) {
    logger.info("REDIS_URL not configured; using in-memory LRU cache fallback");
    return { client: null, mode: "memory" };
  }

  try {
    const { default: Redis } = await import("ioredis");
    redisClient = new Redis(env.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 2,
      enableOfflineQueue: false,
      retryStrategy(times) {
        if (times > 3) return null;
        return Math.min(times * 200, 1000);
      },
    });

    redisClient.on("ready", () => {
      redisReady = true;
      logger.info("Redis connection ready");
    });

    redisClient.on("error", (err) => {
      redisReady = false;
      logger.warn("Redis error; falling back to memory cache", { error: err.message });
    });

    redisClient.on("close", () => {
      redisReady = false;
    });

    await redisClient.connect();
    await redisClient.ping();
    redisReady = true;
    return { client: redisClient, mode: "redis" };
  } catch (error) {
    redisReady = false;
    logger.warn("Could not connect to Redis; using memory cache fallback", { error: error.message });
    if (redisClient) {
      redisClient.disconnect();
      redisClient = null;
    }
    return { client: null, mode: "memory" };
  }
}

export function getRedisClient() {
  return redisReady ? redisClient : null;
}

export function getRedisMode() {
  return redisReady ? "redis" : "memory";
}

export async function closeRedis() {
  if (redisClient) {
    try {
      await redisClient.quit();
    } catch {
      redisClient.disconnect();
    }
    redisClient = null;
    redisReady = false;
  }
}
