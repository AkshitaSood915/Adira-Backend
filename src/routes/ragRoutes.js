import { Router } from "express";
import { z } from "zod";
import { ragReindex, ragSearch, ragStatus } from "../controllers/ragController.js";
import { requireAdmin, requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";

const router = Router();

const searchQuerySchema = z.object({
  q: z.string().trim().min(1).max(1000),
  topK: z.coerce.number().int().min(1).max(20).optional(),
  minConfidence: z.coerce.number().min(0).max(1).optional(),
});

const reindexBodySchema = z.object({
  limit: z.coerce.number().int().min(1).max(5000).optional(),
});

router.get("/status", ragStatus);
router.get("/search", validate({ query: searchQuerySchema }), ragSearch);
router.post("/reindex", requireAuth, requireAdmin, validate({ body: reindexBodySchema }), ragReindex);

export default router;
