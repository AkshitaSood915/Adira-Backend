export const COLLECTIONS = {
  USERS: "users",
  CONVERSATIONS: "conversations",
  MESSAGES: "messages",
  FEEDBACK: "feedback",
  KNOWLEDGE_DOCUMENTS: "knowledge_documents",
  SUBSCRIPTIONS: "subscriptions",
  PAYMENTS: "payments",
};

export const FREE_PLAN = {
  planId: "free",
  name: "Free",
  status: "active",
  maxConversations: 25,
  extendedHistory: false,
  premiumResources: false,
};

export const PREMIUM_PLAN = {
  planId: "premium",
  name: "Adira Plus",
  status: "active",
  maxConversations: 500,
  extendedHistory: true,
  premiumResources: true,
};
