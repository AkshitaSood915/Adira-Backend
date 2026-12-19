import { Router } from "express";
import { cacheMetrics, liveness, readiness } from "../controllers/healthController.js";

const router = Router();

router.get("/", liveness);
router.get("/live", liveness);
router.get("/ready", readiness);
router.get("/cache", cacheMetrics);

export default router;
