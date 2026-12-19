import { env } from "../config/env.js";
import { getFirebaseAuth } from "../config/firebase.js";
import { repository } from "../services/db/repository.js";
import { AppError } from "../utils/AppError.js";

const DEV_GUEST_USER = {
  uid: "guest",
  email: null,
  name: "Guest",
  isGuest: true,
  isAdmin: false,
};

function extractBearerToken(req) {
  const header = req.headers.authorization || "";
  if (header.startsWith("Bearer ")) {
    return header.slice(7).trim();
  }
  return null;
}

async function resolveUserFromToken(token) {
  const auth = getFirebaseAuth();
  if (!auth) {
    // Allow explicit test/dev header bypass only outside production
    return null;
  }

  const decoded = await auth.verifyIdToken(token);
  return {
    uid: decoded.uid,
    email: decoded.email || null,
    emailVerified: Boolean(decoded.email_verified),
    name: decoded.name || decoded.email?.split("@")[0] || "User",
    picture: decoded.picture || null,
    isGuest: false,
    isAdmin: env.adminUids.has(decoded.uid) || Boolean(decoded.admin),
  };
}

/**
 * Attaches req.user when a valid Firebase ID token is provided.
 * If AUTH_REQUIRED=false and Firebase is not configured, falls back to guest/dev user.
 */
export async function optionalAuth(req, _res, next) {
  try {
    const token = extractBearerToken(req);
    if (token) {
      const user = await resolveUserFromToken(token);
      if (user) {
        req.user = user;
        return next();
      }
      if (env.isProduction) {
        return next(AppError.serviceUnavailable("Authentication service not configured", "AUTH_UNAVAILABLE"));
      }
    }

    // Convenient local dev/test identity header when Firebase is not configured
    const devUid = req.headers["x-user-id"];
    if (!env.isProduction && !getFirebaseAuth() && typeof devUid === "string" && devUid.trim()) {
      const uid = devUid.trim().slice(0, 128);
      req.user = {
        uid,
        email: null,
        name: uid,
        isGuest: false,
        isAdmin: env.adminUids.has(uid),
      };
      return next();
    }

    req.user = DEV_GUEST_USER;
    return next();
  } catch (error) {
    return next(AppError.unauthorized("Invalid or expired authentication token", "INVALID_TOKEN"));
  }
}

/**
 * Requires an authenticated user. Enforces Firebase ID tokens in production
 * or whenever Firebase Admin SDK / AUTH_REQUIRED is active.
 */
export async function requireAuth(req, _res, next) {
  try {
    const token = extractBearerToken(req);
    const auth = getFirebaseAuth();

    if (auth) {
      if (!token) {
        return next(AppError.unauthorized("Bearer Firebase ID token required", "MISSING_TOKEN"));
      }
      const user = await resolveUserFromToken(token);
      if (!user) {
        return next(AppError.unauthorized("Invalid authentication token", "INVALID_TOKEN"));
      }
      req.user = user;
      return next();
    }

    if (env.AUTH_REQUIRED || env.isProduction) {
      return next(
        AppError.serviceUnavailable(
          "Firebase Authentication is required but not configured on the server",
          "AUTH_UNAVAILABLE"
        )
      );
    }

    // Local development fallback before Firebase credentials are added
    const devUid = req.headers["x-user-id"];
    req.user = {
      uid: typeof devUid === "string" && devUid.trim() ? devUid.trim().slice(0, 128) : "local-dev-user",
      email: "dev@local.adira",
      name: "Local Dev User",
      isGuest: false,
      isAdmin: typeof devUid === "string" && env.adminUids.has(devUid.trim()),
    };
    return next();
  } catch {
    return next(AppError.unauthorized("Invalid or expired authentication token", "INVALID_TOKEN"));
  }
}

export function requireAdmin(req, _res, next) {
  if (!req.user || req.user.isGuest) {
    return next(AppError.unauthorized("Authentication required"));
  }
  if (!req.user.isAdmin && env.isProduction) {
    return next(AppError.forbidden("Administrator privileges required"));
  }
  return next();
}

export async function requirePremium(req, _res, next) {
  try {
    if (!req.user || req.user.isGuest) {
      return next(AppError.unauthorized("Sign in to access premium features"));
    }
    const sub = await repository.getSubscription(req.user.uid);
    const isActivePremium = sub?.planId === "premium" && ["active", "trialing"].includes(sub?.status);
    if (!isActivePremium) {
      return next(
        AppError.forbidden("An active Adira Plus subscription is required for this feature", "PREMIUM_REQUIRED")
      );
    }
    req.subscription = sub;
    return next();
  } catch (error) {
    return next(error);
  }
}
