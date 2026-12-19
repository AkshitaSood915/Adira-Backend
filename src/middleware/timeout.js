import { AppError } from "../utils/AppError.js";

export function timeoutMiddleware(timeoutMs = 30000) {
  return (req, res, next) => {
    // Allow streaming SSE responses more headroom if needed
    const timer = setTimeout(() => {
      if (!res.headersSent) {
        next(AppError.timeout(`Request exceeded ${timeoutMs}ms timeout`));
      }
    }, timeoutMs);

    timer.unref?.();
    res.on("finish", () => clearTimeout(timer));
    res.on("close", () => clearTimeout(timer));
    next();
  };
}
