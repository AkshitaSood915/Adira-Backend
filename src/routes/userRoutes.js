import { Router } from "express";
import { z } from "zod";
import { deleteMe, getMe, updateMe } from "../controllers/userController.js";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";

const router = Router();

const updateProfileSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    preferredLanguage: z.string().trim().min(2).max(16).optional(),
    state: z.string().trim().min(2).max(64).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "At least one profile field is required" });

router.use(requireAuth);

router.get("/me", getMe);
router.patch("/me", validate({ body: updateProfileSchema }), updateMe);
router.delete("/me", deleteMe);

export default router;
