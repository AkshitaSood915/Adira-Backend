import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ragService } from "../src/services/rag/ragService.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATASET_PATH = path.resolve(__dirname, "../data/rag_eval_dataset.json");

async function evaluate() {
  const kArg = process.argv.find((a) => a.startsWith("--k="));
  const k = kArg ? Number(kArg.split("=")[1]) : 5;

  ragService.init();
  const dataset = JSON.parse(fs.readFileSync(DATASET_PATH, "utf8"));

  let hits = 0;
  let reciprocalRankSum = 0;
  let keywordCoverageSum = 0;
  const details = [];

  for (const item of dataset) {
    const { passages, mode } = await ragService.retrieve(item.query, {
      topK: k,
      minConfidence: 0.01,
      useCache: false,
    });

    const combined = passages.map((p) => p.text.toLowerCase()).join(" ");
    const matchedKeywords = item.expectedKeywords.filter((kw) => combined.includes(kw.toLowerCase()));
    const coverage = matchedKeywords.length / item.expectedKeywords.length;
    keywordCoverageSum += coverage;

    let firstRank = 0;
    for (let i = 0; i < passages.length; i += 1) {
      const txt = passages[i].text.toLowerCase();
      if (item.expectedKeywords.some((kw) => txt.includes(kw.toLowerCase()))) {
        firstRank = i + 1;
        break;
      }
    }

    if (firstRank > 0 && coverage >= 0.5) hits += 1;
    if (firstRank > 0) reciprocalRankSum += 1 / firstRank;

    details.push({
      id: item.id,
      mode,
      topScore: passages[0]?.score ?? 0,
      firstRelevantRank: firstRank || null,
      keywordCoverage: Number(coverage.toFixed(2)),
    });
  }

  const summary = {
    totalQueries: dataset.length,
    k,
    hitRateAtK: Number((hits / dataset.length).toFixed(4)),
    mrrAtK: Number((reciprocalRankSum / dataset.length).toFixed(4)),
    avgKeywordCoverage: Number((keywordCoverageSum / dataset.length).toFixed(4)),
    details,
  };

  console.log(JSON.stringify(summary, null, 2));
}

evaluate().catch((err) => {
  console.error("Evaluation failed:", err);
  process.exit(1);
});
