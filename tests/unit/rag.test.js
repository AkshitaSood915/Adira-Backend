import { jest } from "@jest/globals";
import { chunkDocument } from "../../src/services/rag/chunker.js";
import { BM25Index } from "../../src/services/rag/bm25.js";
import { ragService } from "../../src/services/rag/ragService.js";
import { cacheService } from "../../src/services/cacheService.js";

describe("RAG Pipeline (Phase 3)", () => {
  beforeEach(() => {
    cacheService.clearMemory();
    cacheService.resetStats();
  });

  test("chunkDocument cleans text, tracks headings, and attaches metadata tags", () => {
    const sample = `
1 CONSTITUTIONAL SCHEME

Article 14 guarantees equality before law and equal protection of the law.
Article 15 prohibits discrimination and allows special provision for women and children.

17 NATIONAL COMMISSION FOR WOMEN
The National Commission for Women (NCW) is a statutory body established in January 1992 to advise the government on policy matters concerning women.
    `;

    const chunks = chunkDocument(sample, { source: "sample.txt", maxWords: 50, overlap: 10 });
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks[0].metadata.source).toBe("sample.txt");
    expect(chunks[0].metadata.tags).toContain("constitutional_rights");
    expect(chunks.some((c) => c.metadata.tags.includes("ncw"))).toBe(true);
  });

  test("BM25Index ranks matching legal passages highest", () => {
    const chunks = [
      { id: "c1", text: "Article 15 prohibits discrimination against women and children.", metadata: { section: "Rights" } },
      { id: "c2", text: "The National Commission for Women handles complaints and policy.", metadata: { section: "NCW" } },
      { id: "c3", text: "Cooking recipes and gardening advice unrelated to law.", metadata: { section: "Misc" } },
    ];
    const index = new BM25Index(chunks);
    const hits = index.search("National Commission for Women complaints", 2);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].chunk.id).toBe("c2");
  });

  test("ragService retrieves from combined_text.txt and populates cache", async () => {
    ragService.init();
    const first = await ragService.retrieve("What is Article 15 special provision for women?", { topK: 3 });
    expect(first.passages.length).toBeGreaterThan(0);
    expect(first.cacheHit).toBe(false);
    expect(first.passages[0].text.toLowerCase()).toMatch(/article 15|women/);

    const second = await ragService.retrieve("What is Article 15 special provision for women?", { topK: 3 });
    expect(second.cacheHit).toBe(true);
  });
});
