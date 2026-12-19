export function sendSuccess(res, data = {}, options = {}) {
  const { statusCode = 200, message = "OK", meta = undefined } = options;
  const payload = {
    success: true,
    message,
    data,
    ...(meta ? { meta } : {}),
    requestId: res.locals?.requestId,
  };
  return res.status(statusCode).json(payload);
}

export function sendError(res, { statusCode = 500, code = "INTERNAL_ERROR", message = "Internal server error", details = undefined }) {
  const payload = {
    success: false,
    error: {
      code,
      message,
      ...(details !== undefined ? { details } : {}),
    },
    requestId: res.locals?.requestId,
  };
  return res.status(statusCode).json(payload);
}
