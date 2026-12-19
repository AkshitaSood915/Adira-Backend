import {
  cancelSubscription,
  createCheckoutSession,
  handleStripeWebhook,
  listPlans,
} from "../services/stripeService.js";
import { repository } from "../services/db/repository.js";
import { sendSuccess } from "../utils/response.js";

export function getPlans(_req, res) {
  return sendSuccess(res, listPlans(), { message: "Subscription plans" });
}

export async function getMySubscription(req, res, next) {
  try {
    const subscription = await repository.getSubscription(req.user.uid);
    return sendSuccess(res, subscription, { message: "Subscription retrieved" });
  } catch (error) {
    return next(error);
  }
}

export async function startCheckout(req, res, next) {
  try {
    const session = await createCheckoutSession({
      user: req.user,
      priceId: req.body?.priceId,
    });
    return sendSuccess(res, session, { statusCode: 201, message: "Checkout session created" });
  } catch (error) {
    return next(error);
  }
}

export async function cancelMySubscription(req, res, next) {
  try {
    const updated = await cancelSubscription(req.user.uid);
    return sendSuccess(res, updated, { message: "Subscription set to cancel at period end" });
  } catch (error) {
    return next(error);
  }
}

export async function stripeWebhook(req, res, next) {
  try {
    const signature = req.headers["stripe-signature"];
    const result = await handleStripeWebhook({ rawBody: req.body, signature });
    return res.status(200).json(result);
  } catch (error) {
    return next(error);
  }
}

export function getPremiumResources(_req, res) {
  return sendSuccess(
    res,
    {
      guides: [
        { id: "safety-plan", title: "Personal Safety Planning Checklist", category: "prevention" },
        { id: "evidence-preservation", title: "Preserving Digital & Physical Evidence Safely", category: "legal" },
        { id: "workplace-posh", title: "Step-by-Step Guide to Filing a POSH Complaint", category: "workplace" },
      ],
    },
    { message: "Premium safety resources" }
  );
}
