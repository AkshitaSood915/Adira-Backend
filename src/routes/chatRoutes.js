import { Router } from "express";
import { z } from "zod";
import { handleChat, handleChatStream, listEmergencyResources } from "../controllers/chatController.js";
import { optionalAuth } from "../middleware/auth.js";
import { chatLimiter } from "../middleware/rateLimiter.js";
import { validate } from "../middleware/validate.js";

const router = Router();

const chatBodySchema = z
  .object({
    query: z.string().trim().min(1).max(4000).optional(),
    QUERY: z.string().trim().min(1).max(4000).optional(),
    conversationId: z.string().trim().min(1).max(128).optional(),
    createConversation: z.boolean().optional(),
  })
  .refine((data) => Boolean(data.query || data.QUERY), {
    message: 'Request body must include a non-empty "query" string',
  });

router.post("/", chatLimiter, optionalAuth, validate({ body: chatBodySchema }), handleChat);
router.post("/stream", chatLimiter, optionalAuth, validate({ body: chatBodySchema }), handleChatStream);
router.get("/resources/emergency", listEmergencyResources);

export default router;
