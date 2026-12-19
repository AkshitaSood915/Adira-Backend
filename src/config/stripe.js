import { env } from "./env.js";
import { logger } from "../utils/logger.js";

let stripeClient = null;
let initAttempted = false;

export async function getStripeClient() {
  if (stripeClient) return stripeClient;
  if (initAttempted && !env.STRIPE_SECRET_KEY) return null;
  initAttempted = true;

  if (!env.STRIPE_SECRET_KEY) {
    logger.info("STRIPE_SECRET_KEY not configured; Stripe endpoints operating in disabled/mock info mode");
    return null;
  }

  const { default: Stripe } = await import("stripe");
  stripeClient = new Stripe(env.STRIPE_SECRET_KEY);
  return stripeClient;
}

export function isStripeConfigured() {
  return Boolean(env.STRIPE_SECRET_KEY);
}
