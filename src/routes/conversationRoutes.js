import { Router } from "express";
import { z } from "zod";
import {
  createConversation,
  deleteConversation,
  deleteMessage,
  getConversation,
  listConversations,
  submitFeedback,
  updateConversation,
} from "../controllers/conversationController.js";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";

const router = Router();

const createSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
});

const updateSchema = z.object({
  title: z.string().trim().min(1).max(120),
});

const paginationQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

const feedbackSchema = z.object({
  messageId: z.string().trim().min(1).max(128),
  rating: z.enum(["up", "down"]),
  comment: z.string().trim().max(1000).optional(),
});

router.use(requireAuth);

router.post("/", validate({ body: createSchema }), createConversation);
router.get("/", validate({ query: paginationQuery }), listConversations);
router.get("/:id", validate({ query: paginationQuery }), getConversation);
router.patch("/:id", validate({ body: updateSchema }), updateConversation);
router.delete("/:id", deleteConversation);
router.delete("/:id/messages/:messageId", deleteMessage);
router.post("/:id/feedback", validate({ body: feedbackSchema }), submitFeedback);

export default router;
