import { ragService } from "../services/rag/ragService.js";
import { sendSuccess } from "../utils/response.js";

export function ragStatus(_req, res) {
  return sendSuccess(res, ragService.getStatus(), { message: "RAG pipeline status" });
}

export async function ragSearch(req, res, next) {
  try {
    const result = await ragService.retrieve(req.query.q, {
      topK: req.query.topK,
      minConfidence: req.query.minConfidence,
      useCache: false,
    });
    return sendSuccess(res, result, { message: "RAG search completed" });
  } catch (error) {
    return next(error);
  }
}

export async function ragReindex(req, res, next) {
  try {
    const result = await ragService.indexEmbeddings({ limit: req.body?.limit });
    return sendSuccess(res, result, { message: "RAG reindex completed" });
  } catch (error) {
    return next(error);
  }
}
