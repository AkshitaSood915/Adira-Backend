import { Router } from "express";
import { z } from "zod";
import {
  cancelMySubscription,
  getMySubscription,
  getPlans,
  getPremiumResources,
  startCheckout,
} from "../controllers/subscriptionController.js";
import { requireAuth, requirePremium } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";

const router = Router();

const checkoutSchema = z.object({
  priceId: z.string().trim().min(1).max(128).optional(),
});

router.get("/plans", getPlans);
router.get("/me", requireAuth, getMySubscription);
router.post("/checkout", requireAuth, validate({ body: checkoutSchema }), startCheckout);
router.post("/cancel", requireAuth, cancelMySubscription);
router.get("/premium-resources", requireAuth, requirePremium, getPremiumResources);

export default router;
