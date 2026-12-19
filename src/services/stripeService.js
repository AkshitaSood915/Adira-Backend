import { env } from "../config/env.js";
import { getStripeClient, isStripeConfigured } from "../config/stripe.js";
import { FREE_PLAN, PREMIUM_PLAN } from "./db/collections.js";
import { repository } from "./db/repository.js";
import { AppError } from "../utils/AppError.js";
import { logger } from "../utils/logger.js";

export function listPlans() {
  return [
    {
      ...FREE_PLAN,
      priceMonthlyUsd: 0,
      features: [
        "Gemini-powered women's safety & legal information chat",
        "Verified Indian helpline directory",
        "Up to 25 saved conversations",
      ],
    },
    {
      ...PREMIUM_PLAN,
      priceMonthlyUsd: 5,
      features: [
        "Extended conversation history (up to 500 conversations)",
        "Priority response capacity",
        "Additional safety & legal education resources",
      ],
    },
  ];
}

export async function createCheckoutSession({ user, priceId = env.STRIPE_PREMIUM_PRICE_ID }) {
  const stripe = await getStripeClient();
  if (!stripe) {
    throw AppError.serviceUnavailable(
      "Stripe is not configured yet. Set STRIPE_SECRET_KEY and STRIPE_PREMIUM_PRICE_ID in .env (test mode recommended).",
      "STRIPE_NOT_CONFIGURED"
    );
  }
  if (!priceId) {
    throw AppError.badRequest("No Stripe price ID configured for the premium plan", undefined, "MISSING_PRICE_ID");
  }

  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: `${env.STRIPE_SUCCESS_URL}?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: env.STRIPE_CANCEL_URL,
    client_reference_id: user.uid,
    ...(user.email ? { customer_email: user.email } : {}),
    metadata: { userId: user.uid },
  });

  return {
    sessionId: session.id,
    url: session.url,
  };
}

export async function cancelSubscription(userId) {
  const existing = await repository.getSubscription(userId);
  if (!existing || existing.planId === "free") {
    throw AppError.badRequest("No active premium subscription found to cancel");
  }

  const stripe = await getStripeClient();
  if (stripe && existing.stripeSubscriptionId) {
    await stripe.subscriptions.update(existing.stripeSubscriptionId, {
      cancel_at_period_end: true,
    });
  }

  return repository.upsertSubscription(userId, {
    status: "canceling",
    cancelAtPeriodEnd: true,
  });
}

export async function handleStripeWebhook({ rawBody, signature }) {
  const stripe = await getStripeClient();
  if (!stripe || !env.STRIPE_WEBHOOK_SECRET) {
    throw AppError.serviceUnavailable("Stripe webhook verification is not configured", "STRIPE_NOT_CONFIGURED");
  }
  if (!signature) {
    throw AppError.badRequest("Missing Stripe-Signature header", undefined, "MISSING_SIGNATURE");
  }

  let event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    throw AppError.badRequest(`Webhook signature verification failed: ${err.message}`, undefined, "INVALID_SIGNATURE");
  }

  return processStripeEvent(event);
}

/**
 * Pure event processor (exported separately for deterministic unit testing).
 */
export async function processStripeEvent(event) {
  const obj = event.data?.object || {};
  const userId = obj.metadata?.userId || obj.client_reference_id;

  logger.info("stripe_webhook_received", { eventType: event.type, eventId: event.id });

  switch (event.type) {
    case "checkout.session.completed": {
      if (!userId) break;
      await repository.upsertSubscription(userId, {
        ...PREMIUM_PLAN,
        status: "active",
        stripeCustomerId: obj.customer || null,
        stripeSubscriptionId: obj.subscription || null,
        cancelAtPeriodEnd: false,
      });
      await repository.recordPayment({
        stripeEventId: event.id,
        userId,
        type: event.type,
        amountTotal: obj.amount_total ?? null,
        currency: obj.currency ?? null,
        status: obj.payment_status || "paid",
      });
      break;
    }

    case "invoice.payment_succeeded": {
      if (userId) {
        await repository.upsertSubscription(userId, { status: "active" });
        await repository.recordPayment({
          stripeEventId: event.id,
          userId,
          type: event.type,
          amountTotal: obj.amount_paid ?? null,
          currency: obj.currency ?? null,
          status: "paid",
        });
      }
      break;
    }

    case "invoice.payment_failed": {
      if (userId) {
        await repository.upsertSubscription(userId, { status: "past_due" });
        await repository.recordPayment({
          stripeEventId: event.id,
          userId,
          type: event.type,
          amountTotal: obj.amount_due ?? null,
          currency: obj.currency ?? null,
          status: "failed",
        });
      }
      break;
    }

    case "customer.subscription.deleted": {
      if (userId) {
        await repository.upsertSubscription(userId, {
          ...FREE_PLAN,
          status: "canceled",
          cancelAtPeriodEnd: false,
        });
      }
      break;
    }

    default:
      break;
  }

  return { received: true, type: event.type, configured: isStripeConfigured() };
}
