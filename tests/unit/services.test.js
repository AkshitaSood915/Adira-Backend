import { jest } from "@jest/globals";
import { generateAnswer, streamAnswer, embedText, generateStructuredJson } from "../../src/services/geminiService.js";
import { cacheService } from "../../src/services/cacheService.js";
import { buildRollingSummary, deriveConversationTitle, expandFollowUpQuery } from "../../src/services/memoryService.js";
import { processStripeEvent } from "../../src/services/stripeService.js";
import { repository } from "../../src/services/db/repository.js";

describe("Gemini Service, Cache, Memory & Stripe (Phases 2, 4, 7, 8)", () => {
  beforeEach(() => {
    cacheService.clearMemory();
    cacheService.resetStats();
    repository.resetMemory();
  });

  test("generateAnswer uses injected Gemini client and returns grounded response", async () => {
    const mockClient = {
      models: {
        generateContent: jest.fn().mockResolvedValue({
          text: "Article 15(3) allows special provisions for women [Source 1].",
          usageMetadata: { totalTokenCount: 42 },
        }),
      },
    };

    const result = await generateAnswer({
      query: "What does Article 15(3) say?",
      passages: [{ text: "The State can make special provision for women and children.", score: 0.9, metadata: { section: "Rights" } }],
      client: mockClient,
    });

    expect(mockClient.models.generateContent).toHaveBeenCalledTimes(1);
    expect(result.usedFallback).toBe(false);
    expect(result.text).toContain("Article 15(3)");
    expect(result.usage.totalTokenCount).toBe(42);
  });

  test("generateAnswer falls back safely without GEMINI_API_KEY", async () => {
    const result = await generateAnswer({
      query: "Article 14",
      passages: [{ text: "Equality before law.", score: 0.85, metadata: { section: "Rights" } }],
    });
    expect(result.usedFallback).toBe(true);
    expect(result.text).toContain("Equality before law.");
  });

  test("streamAnswer yields streamed chunks from Gemini client", async () => {
    async function* fakeStream() {
      yield { text: "Hello " };
      yield { text: "from Gemini." };
    }
    const mockClient = {
      models: {
        generateContentStream: jest.fn().mockResolvedValue(fakeStream()),
      },
    };

    const chunks = [];
    for await (const chunk of streamAnswer({ query: "Test", client: mockClient })) {
      chunks.push(chunk);
    }
    expect(chunks.join("")).toBe("Hello from Gemini.");
  });

  test("embedText and generateStructuredJson call Gemini SDK methods", async () => {
    const mockClient = {
      models: {
        embedContent: jest.fn().mockResolvedValue({ embedding: { values: [0.1, 0.2, 0.3] } }),
        generateContent: jest.fn().mockResolvedValue({ text: '{"category":"legal"}' }),
      },
    };

    const vec = await embedText("domestic violence protection", { client: mockClient });
    expect(vec).toEqual([0.1, 0.2, 0.3]);

    const json = await generateStructuredJson({ prompt: "Classify", client: mockClient });
    expect(json).toEqual({ category: "legal" });
  });

  test("cacheService supports set/get/invalidatePrefix and hit-rate metrics", async () => {
    const k1 = cacheService.buildKey("rag", "q1", "global");
    const k2 = cacheService.buildKey("rag", "q2", "global");
    await cacheService.set(k1, { ok: 1 }, 60);
    await cacheService.set(k2, { ok: 2 }, 60);

    expect(await cacheService.get(k1)).toEqual({ ok: 1 });
    expect(await cacheService.get("missing")).toBeNull();

    await cacheService.invalidatePrefix("adira:rag:");
    expect(await cacheService.get(k1)).toBeNull();
    expect(cacheService.getStats().hits).toBe(1);
  });

  test("memory helpers derive titles, summarize history, and expand follow-ups", () => {
    expect(deriveConversationTitle("How can I file a complaint with NCW?")).toBe("How can I file a complaint with NCW?");
    const summary = buildRollingSummary("", [
      { role: "user", content: "What is domestic violence protection?" },
      { role: "assistant", content: "You can seek a protection order under the Act." },
    ]);
    expect(summary).toContain("domestic violence protection");
    expect(expandFollowUpQuery("How do I file it?", [{ role: "user", content: "NCW complaint" }])).toContain("NCW complaint");
  });

  test("processStripeEvent activates, marks past_due, and cancels subscription", async () => {
    await processStripeEvent({
      id: "evt_1",
      type: "checkout.session.completed",
      data: {
        object: {
          customer: "cus_123",
          subscription: "sub_123",
          amount_total: 500,
          currency: "usd",
          payment_status: "paid",
          metadata: { userId: "user-1" },
        },
      },
    });
    let sub = await repository.getSubscription("user-1");
    expect(sub.planId).toBe("premium");
    expect(sub.status).toBe("active");

    await processStripeEvent({
      id: "evt_2",
      type: "invoice.payment_failed",
      data: { object: { metadata: { userId: "user-1" }, amount_due: 500, currency: "usd" } },
    });
    sub = await repository.getSubscription("user-1");
    expect(sub.status).toBe("past_due");

    await processStripeEvent({
      id: "evt_3",
      type: "customer.subscription.deleted",
      data: { object: { metadata: { userId: "user-1" } } },
    });
    sub = await repository.getSubscription("user-1");
    expect(sub.planId).toBe("free");
    expect(sub.status).toBe("canceled");
  });
});
