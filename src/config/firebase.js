import { env } from "./env.js";
import { logger } from "../utils/logger.js";

let firebaseApp = null;
let firestoreDb = null;
let firebaseAuth = null;
let initAttempted = false;

function parseServiceAccount() {
  if (env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    try {
      return JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
    } catch (error) {
      logger.warn("Failed to parse FIREBASE_SERVICE_ACCOUNT_JSON", { error: error.message });
      return null;
    }
  }

  if (env.FIREBASE_PROJECT_ID && env.FIREBASE_CLIENT_EMAIL && env.FIREBASE_PRIVATE_KEY) {
    return {
      projectId: env.FIREBASE_PROJECT_ID,
      clientEmail: env.FIREBASE_CLIENT_EMAIL,
      privateKey: env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n"),
    };
  }

  return null;
}

export async function initFirebase() {
  if (initAttempted) {
    return { app: firebaseApp, auth: firebaseAuth, db: firestoreDb, mode: firebaseApp ? "firebase" : "memory" };
  }
  initAttempted = true;

  const serviceAccount = parseServiceAccount();
  if (!serviceAccount) {
    logger.info("Firebase credentials not set; running Auth/DB in local fallback mode");
    return { app: null, auth: null, db: null, mode: "memory" };
  }

  try {
    const adminMod = await import("firebase-admin");
    const admin = adminMod.default || adminMod;

    if (!admin.apps.length) {
      firebaseApp = admin.initializeApp({
        credential: admin.credential.cert(serviceAccount),
      });
    } else {
      firebaseApp = admin.app();
    }

    firebaseAuth = admin.auth(firebaseApp);
    firestoreDb = admin.firestore(firebaseApp);
    logger.info("Firebase Admin SDK initialized", { projectId: serviceAccount.projectId });
    return { app: firebaseApp, auth: firebaseAuth, db: firestoreDb, mode: "firebase" };
  } catch (error) {
    logger.warn("Firebase Admin initialization failed; using fallback mode", { error: error.message });
    firebaseApp = null;
    firebaseAuth = null;
    firestoreDb = null;
    return { app: null, auth: null, db: null, mode: "memory" };
  }
}

export function getFirebaseAuth() {
  return firebaseAuth;
}

export function getFirestore() {
  return firestoreDb;
}

export function getFirebaseMode() {
  return firebaseApp ? "firebase" : "memory";
}
