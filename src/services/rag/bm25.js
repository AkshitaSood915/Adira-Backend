import { tokenize } from "../../utils/text.js";

/**
 * Okapi BM25 keyword retriever in pure JavaScript.
 * Significantly outperforms naive TF-IDF on varying-length legal passages.
 */
export class BM25Index {
  constructor(chunks = [], { k1 = 1.5, b = 0.75 } = {}) {
    this.k1 = k1;
    this.b = b;
    this.chunks = chunks;
    this.docCount = chunks.length;
    this.docLengths = [];
    this.avgDocLength = 0;
    this.termFreqs = [];
    this.docFreq = new Map();

    this._build();
  }

  _build() {
    let totalLength = 0;

    for (const chunk of this.chunks) {
      const tokens = tokenize(`${chunk.metadata?.section || ""} ${chunk.text}`);
      this.docLengths.push(tokens.length);
      totalLength += tokens.length;

      const freqs = new Map();
      for (const token of tokens) {
        freqs.set(token, (freqs.get(token) || 0) + 1);
      }
      this.termFreqs.push(freqs);

      for (const uniqueToken of freqs.keys()) {
        this.docFreq.set(uniqueToken, (this.docFreq.get(uniqueToken) || 0) + 1);
      }
    }

    this.avgDocLength = this.docCount > 0 ? totalLength / this.docCount : 0;
  }

  search(query, topK = 10) {
    if (!this.docCount) return [];
    const queryTokens = tokenize(query);
    if (!queryTokens.length) return [];

    const results = [];
    for (let i = 0; i < this.docCount; i += 1) {
      const freqs = this.termFreqs[i];
      const dl = this.docLengths[i] || 1;
      let score = 0;

      for (const term of queryTokens) {
        const tf = freqs.get(term) || 0;
        if (!tf) continue;
        const df = this.docFreq.get(term) || 0;
        const idf = Math.log(1 + (this.docCount - df + 0.5) / (df + 0.5));
        const denom = tf + this.k1 * (1 - this.b + this.b * (dl / (this.avgDocLength || 1)));
        score += idf * ((tf * (this.k1 + 1)) / denom);
      }

      if (score > 0) {
        results.push({ chunk: this.chunks[i], score });
      }
    }

    results.sort((a, b) => b.score - a.score);
    const maxScore = results[0]?.score || 1;
    return results.slice(0, topK).map((r) => ({
      chunk: r.chunk,
      rawScore: r.score,
      score: r.score / maxScore,
    }));
  }
}
