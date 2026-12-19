import { initQdrant } from "../src/config/qdrant.js";
import { ragService } from "../src/services/rag/ragService.js";
import { logger } from "../src/utils/logger.js";

async function run() {
  const limitArg = process.argv.find((a) => a.startsWith("--limit="));
  const limit = limitArg ? Number(limitArg.split("=")[1]) : undefined;

  await initQdrant();
  const status = ragService.init();
  logger.info("Starting knowledge base ingestion", { chunkCount: status.chunkCount, limit });

  const result = await ragService.indexEmbeddings({ limit });
  console.log(JSON.stringify(result, null, 2));
}

run().catch((err) => {
  console.error("Ingestion failed:", err);
  process.exit(1);
});
