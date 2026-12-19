const SENSITIVE_KEY_PATTERN = /(api[_-]?key|token|authorization|secret|password|cookie|card|cvv|private[_-]?key|webhook|credential)/i;
const SENSITIVE_VALUE_PATTERNS = [
  /AIza[0-9A-Za-z\-_]{20,}/g,
  /sk_(?:live|test)_[0-9A-Za-z]{16,}/g,
  /whsec_[0-9A-Za-z]{16,}/g,
  /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi,
  /\b\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4}\b/g,
  /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
];

export function redactString(value) {
  let result = String(value);
  for (const pattern of SENSITIVE_VALUE_PATTERNS) {
    result = result.replace(pattern, "[REDACTED]");
  }
  return result;
}

export function redact(input, seen = new WeakSet()) {
  if (input === null || input === undefined) return input;
  if (typeof input === "string") return redactString(input);
  if (typeof input !== "object") return input;
  if (input instanceof Error) {
    return {
      name: input.name,
      message: redactString(input.message),
      ...(process.env.NODE_ENV !== "production" ? { stack: redactString(input.stack || "") } : {}),
    };
  }
  if (seen.has(input)) return "[Circular]";
  seen.add(input);

  if (Array.isArray(input)) {
    return input.map((item) => redact(item, seen));
  }

  const out = {};
  for (const [key, val] of Object.entries(input)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = "[REDACTED]";
    } else {
      out[key] = redact(val, seen);
    }
  }
  return out;
}

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

function emit(level, message, context = {}) {
  const configured = (process.env.LOG_LEVEL || (process.env.NODE_ENV === "test" ? "silent" : "info")).toLowerCase();
  if ((LEVELS[level] ?? 20) < (LEVELS[configured] ?? 20)) return;

  const entry = {
    ts: new Date().toISOString(),
    level,
    msg: redactString(message),
    ...redact(context),
  };

  const line = JSON.stringify(entry);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export const logger = {
  debug: (msg, ctx) => emit("debug", msg, ctx),
  info: (msg, ctx) => emit("info", msg, ctx),
  warn: (msg, ctx) => emit("warn", msg, ctx),
  error: (msg, ctx) => emit("error", msg, ctx),
};
