import { env } from "../config/env.js";
import { getRedisClient } from "../config/redis.js";
import { logger } from "../utils/logger.js";

const MAX_MEMORY_ENTRIES = 500;

class CacheService {
  constructor() {
    this.memory = new Map();
    this.stats = {
      hits: 0,
      misses: 0,
      sets: 0,
      deletes: 0,
      errors: 0,
    };
  }

  _pruneMemory() {
    const now = Date.now();
    for (const [key, entry] of this.memory) {
      if (entry.expiresAt <= now) {
        this.memory.delete(key);
      }
    }
    while (this.memory.size > MAX_MEMORY_ENTRIES) {
      const oldestKey = this.memory.keys().next().value;
      this.memory.delete(oldestKey);
    }
  }

  buildKey(namespace, identifier, userScope = "global") {
    return `adira:${namespace}:${userScope}:${identifier}`;
  }

  async get(key) {
    const redis = getRedisClient();
    if (redis) {
      try {
        const raw = await redis.get(key);
        if (raw !== null) {
          this.stats.hits += 1;
          return JSON.parse(raw);
        }
        this.stats.misses += 1;
        return null;
      } catch (error) {
        this.stats.errors += 1;
        logger.warn("Redis GET failed; falling back to memory cache", { error: error.message });
      }
    }

    const entry = this.memory.get(key);
    if (!entry) {
      this.stats.misses += 1;
      return null;
    }
    if (entry.expiresAt <= Date.now()) {
      this.memory.delete(key);
      this.stats.misses += 1;
      return null;
    }
    // Refresh LRU order
    this.memory.delete(key);
    this.memory.set(key, entry);
    this.stats.hits += 1;
    return entry.value;
  }

  async set(key, value, ttlSeconds = env.CACHE_TTL_SECONDS) {
    const safeTtl = Math.max(1, Math.floor(ttlSeconds));
    this.stats.sets += 1;

    const redis = getRedisClient();
    if (redis) {
      try {
        await redis.set(key, JSON.stringify(value), "EX", safeTtl);
        return true;
      } catch (error) {
        this.stats.errors += 1;
        logger.warn("Redis SET failed; writing to memory cache", { error: error.message });
      }
    }

    this._pruneMemory();
    this.memory.set(key, {
      value,
      expiresAt: Date.now() + safeTtl * 1000,
    });
    return true;
  }

  async del(key) {
    this.stats.deletes += 1;
    this.memory.delete(key);

    const redis = getRedisClient();
    if (redis) {
      try {
        await redis.del(key);
      } catch (error) {
        this.stats.errors += 1;
        logger.warn("Redis DEL failed", { error: error.message });
      }
    }
  }

  async invalidatePrefix(prefix) {
    for (const key of Array.from(this.memory.keys())) {
      if (key.startsWith(prefix)) {
        this.memory.delete(key);
        this.stats.deletes += 1;
      }
    }

    const redis = getRedisClient();
    if (redis) {
      try {
        let cursor = "0";
        do {
          const [nextCursor, keys] = await redis.scan(cursor, "MATCH", `${prefix}*`, "COUNT", 100);
          cursor = nextCursor;
          if (keys.length) {
            await redis.del(...keys);
            this.stats.deletes += keys.length;
          }
        } while (cursor !== "0");
      } catch (error) {
        this.stats.errors += 1;
        logger.warn("Redis prefix invalidation failed", { prefix, error: error.message });
      }
    }
  }

  getStats() {
    const total = this.stats.hits + this.stats.misses;
    return {
      ...this.stats,
      hitRate: total > 0 ? Number((this.stats.hits / total).toFixed(4)) : 0,
      memoryEntries: this.memory.size,
      backend: getRedisClient() ? "redis" : "memory",
    };
  }

  resetStats() {
    this.stats = { hits: 0, misses: 0, sets: 0, deletes: 0, errors: 0 };
  }

  clearMemory() {
    this.memory.clear();
  }
}

export const cacheService = new CacheService();
