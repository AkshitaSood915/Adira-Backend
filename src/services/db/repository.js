import crypto from "node:crypto";
import { getFirestore } from "../../config/firebase.js";
import { COLLECTIONS, FREE_PLAN } from "./collections.js";

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix = "id") {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
}

/**
 * In-memory fallback mirroring the Firestore schema so local development,
 * CI, and tests run cleanly without Firebase credentials.
 */
class MemoryStore {
  constructor() {
    this.users = new Map();
    this.conversations = new Map();
    this.messages = new Map(); // conversationId -> Array<message>
    this.feedback = new Map();
    this.knowledgeDocuments = new Map();
    this.subscriptions = new Map();
    this.payments = new Map();
  }

  clear() {
    this.users.clear();
    this.conversations.clear();
    this.messages.clear();
    this.feedback.clear();
    this.knowledgeDocuments.clear();
    this.subscriptions.clear();
    this.payments.clear();
  }
}

const memory = new MemoryStore();

export const repository = {
  getMode() {
    return getFirestore() ? "firestore" : "memory";
  },

  resetMemory() {
    memory.clear();
  },

  // ---------------- USERS ----------------
  async getUser(uid) {
    const db = getFirestore();
    if (db) {
      const snap = await db.collection(COLLECTIONS.USERS).doc(uid).get();
      return snap.exists ? { uid, ...snap.data() } : null;
    }
    return memory.users.get(uid) || null;
  },

  async upsertUser(uid, profile) {
    const ts = nowIso();
    const db = getFirestore();
    if (db) {
      const ref = db.collection(COLLECTIONS.USERS).doc(uid);
      const existing = await ref.get();
      const payload = {
        ...profile,
        uid,
        updatedAt: ts,
        ...(existing.exists ? {} : { createdAt: ts }),
      };
      await ref.set(payload, { merge: true });
      const fresh = await ref.get();
      return { uid, ...fresh.data() };
    }
    const existing = memory.users.get(uid);
    const record = {
      ...(existing || { uid, createdAt: ts }),
      ...profile,
      uid,
      updatedAt: ts,
    };
    memory.users.set(uid, record);
    return record;
  },

  async deleteUserData(uid) {
    const db = getFirestore();
    if (db) {
      const convSnap = await db.collection(COLLECTIONS.CONVERSATIONS).where("userId", "==", uid).get();
      for (const doc of convSnap.docs) {
        const msgSnap = await doc.ref.collection(COLLECTIONS.MESSAGES).get();
        const batch = db.batch();
        for (const msg of msgSnap.docs) batch.delete(msg.ref);
        batch.delete(doc.ref);
        await batch.commit();
      }
      const fbSnap = await db.collection(COLLECTIONS.FEEDBACK).where("userId", "==", uid).get();
      const fbBatch = db.batch();
      for (const doc of fbSnap.docs) fbBatch.delete(doc.ref);
      fbBatch.delete(db.collection(COLLECTIONS.USERS).doc(uid));
      fbBatch.delete(db.collection(COLLECTIONS.SUBSCRIPTIONS).doc(uid));
      await fbBatch.commit();
      return { deletedConversations: convSnap.size };
    }

    let deletedConversations = 0;
    for (const [id, conv] of memory.conversations) {
      if (conv.userId === uid) {
        memory.conversations.delete(id);
        memory.messages.delete(id);
        deletedConversations += 1;
      }
    }
    for (const [id, fb] of memory.feedback) {
      if (fb.userId === uid) memory.feedback.delete(id);
    }
    memory.users.delete(uid);
    memory.subscriptions.delete(uid);
    return { deletedConversations };
  },

  // ---------------- CONVERSATIONS ----------------
  async createConversation({ userId, title = "New conversation" }) {
    const id = makeId("conv");
    const ts = nowIso();
    const record = {
      id,
      userId,
      title,
      summary: "",
      messageCount: 0,
      createdAt: ts,
      updatedAt: ts,
    };
    const db = getFirestore();
    if (db) {
      await db.collection(COLLECTIONS.CONVERSATIONS).doc(id).set(record);
      return record;
    }
    memory.conversations.set(id, record);
    memory.messages.set(id, []);
    return record;
  },

  async getConversation(conversationId) {
    const db = getFirestore();
    if (db) {
      const snap = await db.collection(COLLECTIONS.CONVERSATIONS).doc(conversationId).get();
      return snap.exists ? { id: snap.id, ...snap.data() } : null;
    }
    return memory.conversations.get(conversationId) || null;
  },

  async listConversations(userId, { limit = 20, offset = 0 } = {}) {
    const safeLimit = Math.min(Math.max(1, Number(limit) || 20), 100);
    const safeOffset = Math.max(0, Number(offset) || 0);

    const db = getFirestore();
    if (db) {
      const snap = await db
        .collection(COLLECTIONS.CONVERSATIONS)
        .where("userId", "==", userId)
        .orderBy("updatedAt", "desc")
        .offset(safeOffset)
        .limit(safeLimit)
        .get();
      const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      return { items, limit: safeLimit, offset: safeOffset, hasMore: items.length === safeLimit };
    }

    const all = Array.from(memory.conversations.values())
      .filter((c) => c.userId === userId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const items = all.slice(safeOffset, safeOffset + safeLimit);
    return {
      items,
      total: all.length,
      limit: safeLimit,
      offset: safeOffset,
      hasMore: safeOffset + safeLimit < all.length,
    };
  },

  async updateConversation(conversationId, patch) {
    const ts = nowIso();
    const db = getFirestore();
    if (db) {
      const ref = db.collection(COLLECTIONS.CONVERSATIONS).doc(conversationId);
      await ref.set({ ...patch, updatedAt: ts }, { merge: true });
      const fresh = await ref.get();
      return fresh.exists ? { id: fresh.id, ...fresh.data() } : null;
    }
    const existing = memory.conversations.get(conversationId);
    if (!existing) return null;
    const updated = { ...existing, ...patch, updatedAt: ts };
    memory.conversations.set(conversationId, updated);
    return updated;
  },

  async deleteConversation(conversationId) {
    const db = getFirestore();
    if (db) {
      const ref = db.collection(COLLECTIONS.CONVERSATIONS).doc(conversationId);
      const msgs = await ref.collection(COLLECTIONS.MESSAGES).get();
      const batch = db.batch();
      for (const doc of msgs.docs) batch.delete(doc.ref);
      batch.delete(ref);
      await batch.commit();
      return true;
    }
    memory.messages.delete(conversationId);
    return memory.conversations.delete(conversationId);
  },

  // ---------------- MESSAGES ----------------
  async addMessage(conversationId, { userId, role, content, sources = [], metadata = {} }) {
    const id = makeId("msg");
    const ts = nowIso();
    const record = {
      id,
      conversationId,
      userId,
      role,
      content,
      sources,
      metadata,
      createdAt: ts,
    };

    const db = getFirestore();
    if (db) {
      const convRef = db.collection(COLLECTIONS.CONVERSATIONS).doc(conversationId);
      await convRef.collection(COLLECTIONS.MESSAGES).doc(id).set(record);
      const convSnap = await convRef.get();
      const currentCount = convSnap.exists ? Number(convSnap.data()?.messageCount || 0) : 0;
      await convRef.set({ messageCount: currentCount + 1, updatedAt: ts }, { merge: true });
      return record;
    }

    const list = memory.messages.get(conversationId) || [];
    list.push(record);
    memory.messages.set(conversationId, list);
    const conv = memory.conversations.get(conversationId);
    if (conv) {
      conv.messageCount = list.length;
      conv.updatedAt = ts;
    }
    return record;
  },

  async listMessages(conversationId, { limit = 50, offset = 0 } = {}) {
    const safeLimit = Math.min(Math.max(1, Number(limit) || 50), 200);
    const safeOffset = Math.max(0, Number(offset) || 0);

    const db = getFirestore();
    if (db) {
      const snap = await db
        .collection(COLLECTIONS.CONVERSATIONS)
        .doc(conversationId)
        .collection(COLLECTIONS.MESSAGES)
        .orderBy("createdAt", "asc")
        .offset(safeOffset)
        .limit(safeLimit)
        .get();
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    }

    const list = memory.messages.get(conversationId) || [];
    return list.slice(safeOffset, safeOffset + safeLimit);
  },

  async deleteMessage(conversationId, messageId) {
    const db = getFirestore();
    if (db) {
      const ref = db
        .collection(COLLECTIONS.CONVERSATIONS)
        .doc(conversationId)
        .collection(COLLECTIONS.MESSAGES)
        .doc(messageId);
      const snap = await ref.get();
      if (!snap.exists) return false;
      await ref.delete();
      const convRef = db.collection(COLLECTIONS.CONVERSATIONS).doc(conversationId);
      const convSnap = await convRef.get();
      if (convSnap.exists) {
        const count = Math.max(0, Number(convSnap.data()?.messageCount || 1) - 1);
        await convRef.set({ messageCount: count, updatedAt: nowIso() }, { merge: true });
      }
      return true;
    }

    const list = memory.messages.get(conversationId) || [];
    const idx = list.findIndex((m) => m.id === messageId);
    if (idx === -1) return false;
    list.splice(idx, 1);
    memory.messages.set(conversationId, list);
    const conv = memory.conversations.get(conversationId);
    if (conv) {
      conv.messageCount = list.length;
      conv.updatedAt = nowIso();
    }
    return true;
  },

  // ---------------- FEEDBACK ----------------
  async addFeedback({ userId, conversationId, messageId, rating, comment = "" }) {
    const id = makeId("fb");
    const ts = nowIso();
    const record = { id, userId, conversationId, messageId, rating, comment, createdAt: ts };
    const db = getFirestore();
    if (db) {
      await db.collection(COLLECTIONS.FEEDBACK).doc(id).set(record);
      return record;
    }
    memory.feedback.set(id, record);
    return record;
  },

  // ---------------- KNOWLEDGE DOCUMENTS ----------------
  async upsertKnowledgeDocument(docId, meta) {
    const ts = nowIso();
    const record = { id: docId, ...meta, updatedAt: ts };
    const db = getFirestore();
    if (db) {
      await db.collection(COLLECTIONS.KNOWLEDGE_DOCUMENTS).doc(docId).set(record, { merge: true });
      return record;
    }
    memory.knowledgeDocuments.set(docId, record);
    return record;
  },

  // ---------------- SUBSCRIPTIONS & PAYMENTS ----------------
  async getSubscription(userId) {
    const db = getFirestore();
    if (db) {
      const snap = await db.collection(COLLECTIONS.SUBSCRIPTIONS).doc(userId).get();
      if (snap.exists) return { userId, ...snap.data() };
      return { userId, ...FREE_PLAN };
    }
    return memory.subscriptions.get(userId) || { userId, ...FREE_PLAN };
  },

  async upsertSubscription(userId, data) {
    const ts = nowIso();
    const db = getFirestore();
    if (db) {
      const ref = db.collection(COLLECTIONS.SUBSCRIPTIONS).doc(userId);
      await ref.set({ userId, ...data, updatedAt: ts }, { merge: true });
      const fresh = await ref.get();
      return { userId, ...fresh.data() };
    }
    const existing = memory.subscriptions.get(userId) || { userId, ...FREE_PLAN };
    const updated = { ...existing, ...data, userId, updatedAt: ts };
    memory.subscriptions.set(userId, updated);
    return updated;
  },

  async recordPayment(data) {
    const id = data.stripeEventId || makeId("pay");
    const ts = nowIso();
    const record = { id, ...data, createdAt: ts };
    const db = getFirestore();
    if (db) {
      await db.collection(COLLECTIONS.PAYMENTS).doc(id).set(record, { merge: true });
      return record;
    }
    memory.payments.set(id, record);
    return record;
  },
};
