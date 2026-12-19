import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import swaggerUi from "swagger-ui-express";
import { env } from "./config/env.js";
import { requestIdMiddleware } from "./middleware/requestId.js";
import { globalLimiter } from "./middleware/rateLimiter.js";
import { timeoutMiddleware } from "./middleware/timeout.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { optionalAuth } from "./middleware/auth.js";
import { handleChat } from "./controllers/chatController.js";
import { rootInfo } from "./controllers/healthController.js";
import { stripeWebhook } from "./controllers/subscriptionController.js";
import healthRoutes from "./routes/healthRoutes.js";
import apiRoutes from "./routes/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OPENAPI_PATH = path.resolve(__dirname, "../docs/openapi.json");

function loadOpenApiSpec() {
  try {
    if (fs.existsSync(OPENAPI_PATH)) {
      return JSON.parse(fs.readFileSync(OPENAPI_PATH, "utf8"));
    }
  } catch {
    // Ignore missing/invalid spec during early startup
  }
  return null;
}

export function createApp() {
  const app = express();

  app.disable("x-powered-by");
  app.use(helmet({ contentSecurityPolicy: false }));

  app.use(
    cors({
      origin: env.allowedOrigins.includes("*") ? true : env.allowedOrigins,
      credentials: true,
    })
  );

  app.use(requestIdMiddleware);

  // Stripe webhooks require the raw request body for signature verification
  app.post(
    "/api/subscriptions/webhook",
    express.raw({ type: "application/json", limit: "2mb" }),
    stripeWebhook
  );

  app.use(express.json({ limit: "1mb" }));
  app.use(globalLimiter);
  app.use(timeoutMiddleware(env.REQUEST_TIMEOUT_MS));

  // Root & health checks
  app.get("/", rootInfo);
  app.use("/health", healthRoutes);

  // Swagger / OpenAPI docs
  const openApiSpec = loadOpenApiSpec();
  if (openApiSpec) {
    app.get("/api/docs/openapi.json", (_req, res) => res.json(openApiSpec));
    app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(openApiSpec));
  }

  // Legacy root POST compatibility for existing frontend clients
  app.post("/", optionalAuth, handleChat);

  // Versioned modular API routes
  app.use("/api", apiRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
