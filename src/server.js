import { env } from "./config/env.js";
import { initFirebase } from "./config/firebase.js";
import { closeRedis, initRedis } from "./config/redis.js";
import { initQdrant } from "./config/qdrant.js";
import { ragService } from "./services/rag/ragService.js";
import { logger } from "./utils/logger.js";
import { createApp } from "./app.js";

async function bootstrap() {
  await Promise.all([initFirebase(), initRedis(), initQdrant()]);
  ragService.init();

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    logger.info("Adira Gemini backend listening", {
      url: `http://localhost:${env.PORT}`,
      docs: `http://localhost:${env.PORT}/api/docs`,
      geminiConfigured: Boolean(env.GEMINI_API_KEY),
      env: env.NODE_ENV,
    });
  });

  const shutdown = async (signal) => {
    logger.info("Graceful shutdown initiated", { signal });
    server.close(async () => {
      await closeRedis();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref?.();
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

bootstrap().catch((error) => {
  logger.error("Failed to start Adira backend", { error });
  process.exit(1);
});
