import { repository } from "../services/db/repository.js";
import { getOwnedConversation } from "../services/memoryService.js";
import { AppError } from "../utils/AppError.js";
import { sendSuccess } from "../utils/response.js";

export async function createConversation(req, res, next) {
  try {
    const conv = await repository.createConversation({
      userId: req.user.uid,
      title: req.body?.title || "New conversation",
    });
    return sendSuccess(res, conv, { statusCode: 201, message: "Conversation created" });
  } catch (error) {
    return next(error);
  }
}

export async function listConversations(req, res, next) {
  try {
    const result = await repository.listConversations(req.user.uid, {
      limit: req.query?.limit,
      offset: req.query?.offset,
    });
    return sendSuccess(res, result.items, {
      message: "Conversations retrieved",
      meta: {
        limit: result.limit,
        offset: result.offset,
        hasMore: result.hasMore,
        ...(result.total !== undefined ? { total: result.total } : {}),
      },
    });
  } catch (error) {
    return next(error);
  }
}

export async function getConversation(req, res, next) {
  try {
    const conv = await getOwnedConversation(req.params.id, req.user.uid);
    const messages = await repository.listMessages(conv.id, {
      limit: req.query?.limit || 100,
      offset: req.query?.offset || 0,
    });
    return sendSuccess(res, { ...conv, messages }, { message: "Conversation retrieved" });
  } catch (error) {
    return next(error);
  }
}

export async function updateConversation(req, res, next) {
  try {
    await getOwnedConversation(req.params.id, req.user.uid);
    const updated = await repository.updateConversation(req.params.id, {
      title: req.body.title,
    });
    return sendSuccess(res, updated, { message: "Conversation updated" });
  } catch (error) {
    return next(error);
  }
}

export async function deleteConversation(req, res, next) {
  try {
    await getOwnedConversation(req.params.id, req.user.uid);
    await repository.deleteConversation(req.params.id);
    return sendSuccess(res, { deleted: true, id: req.params.id }, { message: "Conversation deleted" });
  } catch (error) {
    return next(error);
  }
}

export async function deleteMessage(req, res, next) {
  try {
    await getOwnedConversation(req.params.id, req.user.uid);
    const deleted = await repository.deleteMessage(req.params.id, req.params.messageId);
    if (!deleted) return next(AppError.notFound("Message not found"));
    return sendSuccess(res, { deleted: true, messageId: req.params.messageId }, { message: "Message deleted" });
  } catch (error) {
    return next(error);
  }
}

export async function submitFeedback(req, res, next) {
  try {
    await getOwnedConversation(req.params.id, req.user.uid);
    const feedback = await repository.addFeedback({
      userId: req.user.uid,
      conversationId: req.params.id,
      messageId: req.params.messageId,
      rating: req.body.rating,
      comment: req.body.comment || "",
    });
    return sendSuccess(res, feedback, { statusCode: 201, message: "Feedback recorded" });
  } catch (error) {
    return next(error);
  }
}
