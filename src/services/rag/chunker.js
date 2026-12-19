import crypto from "node:crypto";
import { cleanText, wordCount } from "../../utils/text.js";

const HEADING_PATTERN = /^(\d{1,2}(\.\d{1,2})?\s+[A-Z][A-Z0-9\s,&()'/-]{3,80}|(?:CHAPTER|PART|SECTION|ARTICLE)\s+[IVX0-9]+[:.\s-]*.*|Functions of the Commission|Introduction|Directive Principles.*)$/;

function detectHeading(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 90) return null;
  if (trimmed.endsWith(".") && trimmed.length > 40) return null;
  if (HEADING_PATTERN.test(trimmed)) return trimmed.replace(/\s+/g, " ");
  return null;
}

function splitLongParagraph(text, maxWords, overlap) {
  // Prefer sentence boundaries first, then fall back to word windows
  const sentences = text.match(/[^.!?;]+[.!?;]?/g) || [text];
  const chunks = [];
  let current = [];
  let currentLen = 0;

  for (const rawSentence of sentences) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;
    const len = wordCount(sentence);

    if (len > maxWords) {
      if (current.length) {
        chunks.push(current.join(" "));
        current = [];
        currentLen = 0;
      }
      const words = sentence.split(/\s+/);
      const step = Math.max(1, maxWords - overlap);
      for (let i = 0; i < words.length; i += step) {
        chunks.push(words.slice(i, i + maxWords).join(" "));
        if (i + maxWords >= words.length) break;
      }
      continue;
    }

    if (currentLen + len > maxWords && current.length) {
      chunks.push(current.join(" "));
      // Carry over trailing overlap words
      const prevWords = current.join(" ").split(/\s+/);
      const tail = prevWords.slice(Math.max(0, prevWords.length - overlap));
      current = tail.length ? [tail.join(" ")] : [];
      currentLen = tail.length;
    }

    current.push(sentence);
    currentLen += len;
  }

  if (current.length) chunks.push(current.join(" "));
  return chunks;
}

function makeChunkId(source, index, text) {
  const hash = crypto.createHash("sha256").update(`${source}:${index}:${text.slice(0, 120)}`).digest("hex").slice(0, 12);
  return `chunk_${index}_${hash}`;
}

function inferTags(text) {
  const lower = text.toLowerCase();
  const tags = [];
  if (/\b(article\s+\d+|constitution|fundamental\s+rights?)\b/.test(lower)) tags.push("constitutional_rights");
  if (/\b(domestic\s+violence|protection\s+officer|magistrate|shared\s+household)\b/.test(lower)) tags.push("domestic_violence");
  if (/\b(ncw|national\s+commission\s+for\s+women)\b/.test(lower)) tags.push("ncw");
  if (/\b(dowry|stridhan)\b/.test(lower)) tags.push("dowry");
  if (/\b(workplace|sexual\s+harassment|posh)\b/.test(lower)) tags.push("workplace_safety");
  if (/\b(cyber|online|stalking|internet)\b/.test(lower)) tags.push("cyber_safety");
  if (/\b(fir|police|arrest|bail|detention)\b/.test(lower)) tags.push("police_procedure");
  if (/\b(legal\s+aid|nalsa|article\s+39a)\b/.test(lower)) tags.push("legal_aid");
  if (/\b(marriage|divorce|maintenance|custody)\b/.test(lower)) tags.push("family_law");
  return tags.length ? tags : ["general_women_safety"];
}

/**
 * Cleans raw text and splits it into section-aware overlapping chunks with rich metadata.
 */
export function chunkDocument(rawText, options = {}) {
  const {
    source = "combined_text.txt",
    maxWords = 180,
    overlap = 35,
  } = options;

  const cleaned = cleanText(rawText);
  if (!cleaned) return [];

  const blocks = cleaned.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
  const chunks = [];
  let currentSection = "General";
  let index = 0;

  for (const block of blocks) {
    const lines = block.split("\n");
    const firstHeading = detectHeading(lines[0]);
    if (firstHeading) {
      currentSection = firstHeading;
    }

    const normalizedBlock = block.replace(/\n/g, " ").replace(/\s+/g, " ").trim();
    // Skip heading-only lines after updating currentSection so headings attach to body chunks
    if (firstHeading && lines.length === 1) continue;
    if (wordCount(normalizedBlock) < 6) continue;

    const pieces =
      wordCount(normalizedBlock) <= maxWords
        ? [normalizedBlock]
        : splitLongParagraph(normalizedBlock, maxWords, overlap);

    for (const piece of pieces) {
      const trimmed = piece.trim();
      if (!trimmed) continue;
      chunks.push({
        id: makeChunkId(source, index, trimmed),
        text: trimmed,
        metadata: {
          source,
          section: currentSection,
          chunkIndex: index,
          wordCount: wordCount(trimmed),
          tags: inferTags(`${currentSection} ${trimmed}`),
        },
      });
      index += 1;
    }
  }

  return chunks;
}
