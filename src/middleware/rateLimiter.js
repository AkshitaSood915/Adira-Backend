import { rateLimit } from "express-rate-limit";
import { env } from "../config/env.js";
import { sendError } from "../utils/response.js";

function buildHandler(message) {
  return (_req, res) =>
    sendError(res, {
      statusCode: 429,
      code: "RATE_LIMITED",
      message,
    });
}

export const globalLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.RATE_LIMIT_MAX_REQUESTS,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => env.isTest || req.path === "/health" || req.path === "/health/live",
  handler: buildHandler("Too many requests. Please slow down and try again shortly."),
});

export const chatLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  limit: env.CHAT_RATE_LIMIT_MAX_REQUESTS,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => env.isTest,
  handler: buildHandler("Too many chat messages sent. Please wait a moment before trying again."),
});
