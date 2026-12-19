import { AppError } from "../utils/AppError.js";

export function validate(schemas = {}) {
  return (req, _res, next) => {
    try {
      if (schemas.body) {
        const result = schemas.body.safeParse(req.body);
        if (!result.success) {
          return next(
            AppError.badRequest(
              "Invalid request body",
              result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
              "VALIDATION_ERROR"
            )
          );
        }
        req.body = result.data;
      }

      if (schemas.query) {
        const result = schemas.query.safeParse(req.query);
        if (!result.success) {
          return next(
            AppError.badRequest(
              "Invalid query parameters",
              result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
              "VALIDATION_ERROR"
            )
          );
        }
        req.query = result.data;
      }

      if (schemas.params) {
        const result = schemas.params.safeParse(req.params);
        if (!result.success) {
          return next(
            AppError.badRequest(
              "Invalid path parameters",
              result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
              "VALIDATION_ERROR"
            )
          );
        }
        req.params = result.data;
      }

      return next();
    } catch (error) {
      return next(error);
    }
  };
}
