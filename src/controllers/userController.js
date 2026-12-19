import { repository } from "../services/db/repository.js";
import { sendSuccess } from "../utils/response.js";

export async function getMe(req, res, next) {
  try {
    const stored = await repository.getUser(req.user.uid);
    const subscription = await repository.getSubscription(req.user.uid);
    const profile = {
      uid: req.user.uid,
      email: stored?.email ?? req.user.email ?? null,
      name: stored?.name ?? req.user.name ?? "User",
      preferredLanguage: stored?.preferredLanguage ?? "en",
      state: stored?.state ?? null,
      createdAt: stored?.createdAt ?? null,
      updatedAt: stored?.updatedAt ?? null,
      subscription,
    };
    return sendSuccess(res, profile, { message: "User profile retrieved" });
  } catch (error) {
    return next(error);
  }
}

export async function updateMe(req, res, next) {
  try {
    const allowedPatch = {};
    if (req.body.name !== undefined) allowedPatch.name = req.body.name;
    if (req.body.preferredLanguage !== undefined) allowedPatch.preferredLanguage = req.body.preferredLanguage;
    if (req.body.state !== undefined) allowedPatch.state = req.body.state;
    if (req.user.email && !allowedPatch.email) allowedPatch.email = req.user.email;

    const updated = await repository.upsertUser(req.user.uid, allowedPatch);
    return sendSuccess(res, updated, { message: "User profile updated" });
  } catch (error) {
    return next(error);
  }
}

export async function deleteMe(req, res, next) {
  try {
    const result = await repository.deleteUserData(req.user.uid);
    return sendSuccess(res, { deleted: true, ...result }, { message: "User data deleted" });
  } catch (error) {
    return next(error);
  }
}
