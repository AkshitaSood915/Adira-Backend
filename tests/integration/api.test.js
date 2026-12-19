import request from "supertest";
import { createApp } from "../../src/app.js";
import { ragService } from "../../src/services/rag/ragService.js";
import { repository } from "../../src/services/db/repository.js";
import { cacheService } from "../../src/services/cacheService.js";

describe("Adira API Integration Tests (Supertest)", () => {
  let app;

  beforeAll(() => {
    ragService.init();
    app = createApp();
  });

  beforeEach(() => {
    repository.resetMemory();
    cacheService.clearMemory();
    cacheService.resetStats();
  });

  test("GET / and /health/ready return service info", async () => {
    const root = await request(app).get("/");
    expect(root.status).toBe(200);
    expect(root.body.aiProvider).toBe("google-gemini");

    const ready = await request(app).get("/health/ready");
    expect(ready.status).toBe(200);
    expect(ready.body.data.services.rag.chunkCount).toBeGreaterThan(0);
  });

  test("POST /api/chat validates empty query and answers greetings & RAG questions", async () => {
    const bad = await request(app).post("/api/chat").send({});
    expect(bad.status).toBe(400);
    expect(bad.body.success).toBe(false);

    const greet = await request(app).post("/api/chat").send({ query: "namaste" });
    expect(greet.status).toBe(200);
    expect(greet.body.message).toMatch(/Namaste/i);
    expect(greet.body.RESULT).toBe(greet.body.message);

    const rag = await request(app).post("/api/chat").send({ query: "What does Article 15 say about women?" });
    expect(rag.status).toBe(200);
    expect(rag.body.sources.length).toBeGreaterThan(0);
    expect(rag.body.message).toBeTruthy();
  });

  test("POST / (legacy root route) remains backwards compatible", async () => {
    const res = await request(app).post("/").send({ QUERY: "hello" });
    expect(res.status).toBe(200);
    expect(res.body.RESULT).toMatch(/Namaste/i);
  });

  test("GET /api/chat/resources/emergency returns verified Indian helplines", async () => {
    const res = await request(app).get("/api/chat/resources/emergency");
    expect(res.status).toBe(200);
    expect(res.body.data.resources.some((r) => r.number === "112")).toBe(true);
  });

  test("GET /api/rag/search returns passages and confidence metadata", async () => {
    const res = await request(app).get("/api/rag/search?q=National%20Commission%20for%20Women&topK=3");
    expect(res.status).toBe(200);
    expect(res.body.data.passages.length).toBeGreaterThan(0);
  });

  test("Conversation lifecycle + chat memory + ownership isolation + feedback", async () => {
    const createRes = await request(app)
      .post("/api/conversations")
      .set("x-user-id", "alice")
      .send({ title: "Safety help" });
    expect(createRes.status).toBe(201);
    const convId = createRes.body.data.id;

    // Chat persisted inside Alice's conversation
    const chatRes = await request(app)
      .post("/api/chat")
      .set("x-user-id", "alice")
      .send({ query: "What is the National Commission for Women?", conversationId: convId });
    expect(chatRes.status).toBe(200);
    expect(chatRes.body.conversationId).toBe(convId);

    // Bob cannot read Alice's conversation
    const forbiddenRes = await request(app)
      .get(`/api/conversations/${convId}`)
      .set("x-user-id", "bob");
    expect(forbiddenRes.status).toBe(403);

    // Alice can read both messages and submit feedback
    const getRes = await request(app)
      .get(`/api/conversations/${convId}`)
      .set("x-user-id", "alice");
    expect(getRes.status).toBe(200);
    expect(getRes.body.data.messages.length).toBe(2);

    const assistantMsg = getRes.body.data.messages.find((m) => m.role === "assistant");
    const fbRes = await request(app)
      .post(`/api/conversations/${convId}/feedback`)
      .set("x-user-id", "alice")
      .send({ messageId: assistantMsg.id, rating: "up", comment: "Helpful" });
    expect(fbRes.status).toBe(201);

    // Rename & delete
    const patchRes = await request(app)
      .patch(`/api/conversations/${convId}`)
      .set("x-user-id", "alice")
      .send({ title: "NCW Rights" });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.data.title).toBe("NCW Rights");

    const delRes = await request(app)
      .delete(`/api/conversations/${convId}`)
      .set("x-user-id", "alice");
    expect(delRes.status).toBe(200);
  });

  test("User profile update & data deletion", async () => {
    const patch = await request(app)
      .patch("/api/users/me")
      .set("x-user-id", "alice")
      .send({ name: "Alice", preferredLanguage: "en", state: "Delhi" });
    expect(patch.status).toBe(200);
    expect(patch.body.data.state).toBe("Delhi");

    const me = await request(app).get("/api/users/me").set("x-user-id", "alice");
    expect(me.status).toBe(200);
    expect(me.body.data.name).toBe("Alice");

    const del = await request(app).delete("/api/users/me").set("x-user-id", "alice");
    expect(del.status).toBe(200);
  });

  test("Subscriptions plans & premium gating work", async () => {
    const plans = await request(app).get("/api/subscriptions/plans");
    expect(plans.status).toBe(200);
    expect(plans.body.data.length).toBe(2);

    const gated = await request(app)
      .get("/api/subscriptions/premium-resources")
      .set("x-user-id", "alice");
    expect(gated.status).toBe(403);
  });

  test("POST /api/chat/stream emits SSE meta, token, and done events", async () => {
    const res = await request(app)
      .post("/api/chat/stream")
      .send({ query: "What is Article 14?" });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/event-stream");
    expect(res.text).toContain("event: meta");
    expect(res.text).toContain("event: token");
    expect(res.text).toContain("event: done");
  });

  test("Unknown routes return standardized 404 JSON", async () => {
    const res = await request(app).get("/api/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });
});
