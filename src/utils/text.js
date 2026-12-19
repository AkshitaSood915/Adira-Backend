export const STOP_WORDS = new Set([
  "the", "a", "an", "and", "or", "of", "to", "in", "is", "are", "was", "were",
  "be", "been", "being", "for", "on", "with", "as", "at", "by", "from", "that",
  "this", "these", "those", "it", "its", "i", "me", "my", "you", "your", "we",
  "our", "they", "their", "what", "which", "who", "whom", "whose", "where",
  "when", "why", "how", "can", "could", "would", "should", "shall", "will",
  "do", "does", "did", "have", "has", "had", "not", "no", "if", "then", "than",
  "about", "into", "over", "under", "again", "very", "also", "just", "any",
  "some", "more", "most", "such", "only", "own", "same", "so", "too", "up",
  "down", "out", "off", "please", "tell", "explain", "give", "know",
]);

/**
 * Cleans OCR-noisy legal corpus text (fixes stray whitespace, broken hyphens,
 * page-number artifacts, and control characters) while preserving paragraph boundaries.
 */
export function cleanText(raw = "") {
  return String(raw)
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\t/g, " ")
    // Join words broken across lines with a hyphen (e.g. "protec-\ntion")
    .replace(/([a-zA-Z])-\s*\n\s*([a-zA-Z])/g, "$1$2")
    // Collapse multiple spaces within a line
    .replace(/[ ]{2,}/g, " ")
    // Trim each line
    .split("\n")
    .map((line) => line.trim())
    // Remove standalone page numbers like "2" or "67"
    .filter((line) => !/^\d{1,3}$/.test(line))
    .join("\n")
    // Normalize 3+ newlines into paragraph separator
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function normalizeQuery(text = "") {
  return String(text).replace(/\s+/g, " ").trim();
}

export function tokenize(text = "") {
  const cleaned = String(text).toLowerCase();
  return (cleaned.match(/[a-z0-9]+/g) || []).filter(
    (word) => (word.length > 1 || /^\d+$/.test(word)) && !STOP_WORDS.has(word)
  );
}

export function wordCount(text = "") {
  const trimmed = String(text).trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}
