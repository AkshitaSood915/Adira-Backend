import { Router } from "express";
import chatRoutes from "./chatRoutes.js";
import conversationRoutes from "./conversationRoutes.js";
import userRoutes from "./userRoutes.js";
import subscriptionRoutes from "./subscriptionRoutes.js";
import ragRoutes from "./ragRoutes.js";

const router = Router();

router.use("/chat", chatRoutes);
router.use("/conversations", conversationRoutes);
router.use("/users", userRoutes);
router.use("/subscriptions", subscriptionRoutes);
router.use("/rag", ragRoutes);

export default router;
