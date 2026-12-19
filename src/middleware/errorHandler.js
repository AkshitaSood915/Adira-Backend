import { AppError } from "../utils/AppError.js";
import { logger } from "../utils/logger.js";
import { sendError } from "../utils/response.js";

export function notFoundHandler(req, _res, next) {
  next(AppError.notFound(`Route not found: ${req.method} ${req.originalUrl}`));
}

export function errorHandler(err, req, res, _next) {
  // Handle malformed JSON from express.json()
  if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    return sendError(res, {
      statusCode: 400,
      code: "INVALID_JSON",
      message: "Malformed JSON in request body",
    });
  }

  const isOperational = err instanceof AppError || err?.isOperational;
  const statusCode = isOperational ? err.statusCode : err?.statusCode || 500;
  const code = isOperational ? err.code : "INTERNAL_ERROR";
  const message = isOperational
    ? err.message
    : "An unexpected error occurred while processing the request.";

  logger.error("request_error", {
    requestId: res.locals?.requestId,
    method: req.method,
    path: req.originalUrl,
    statusCode,
    code,
    error: err,
  });

  if (res.headersSent) {
    return res.end();
  }

  return sendError(res, {
    statusCode,
    code,
    message,
    details: isOperational ? err.details : undefined,
  });
}
