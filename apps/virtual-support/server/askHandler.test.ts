/**
 * The ask pipeline names its AI tasks and records usage per stage. AI,
 * embeddings and Supabase are mocked.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const runChat = vi.hoisted(() => vi.fn());
vi.mock("@workspace/ai-client/server", () => ({ runChat }));
vi.mock("./embedCore.js", () => ({
  EMBED_MODEL: "text-embedding-3-small",
  embedTexts: async () => ({ embeddings: [[0.1, 0.2]], tokens: 4 }),
}));

const hit = {
  id: "c1",
  document_id: "d1",
  chunk_index: 0,
  content: "כדי לאפס סיסמה לוחצים על שכחתי סיסמה.",
  similarity: 0.9,
  keyword_rank: 1,
  rrf_score: 0.05,
};
vi.mock("./vsSupabase.js", () => ({
  createVsServiceClient: () => ({
    rpc: async () => ({ data: [hit], error: null }),
    from: () => ({
      select: () => ({
        in: async () => ({
          data: [
            {
              id: "d1",
              title: "איפוס סיסמה",
              body: "<p>כדי לאפס סיסמה לוחצים על שכחתי סיסמה.</p>",
              folder_id: null,
            },
          ],
          error: null,
        }),
      }),
    }),
  }),
}));

const { askDetailed, newTrace, rewriteQuestion } = await import("./askHandler");

function chatReply(content: string, model: string) {
  return { content, usage: { inputTokens: 10, outputTokens: 2 }, task: "", model };
}

beforeEach(() => {
  runChat.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("rewriteQuestion", () => {
  it("does not call the AI without history", async () => {
    expect(await rewriteQuestion("איך מאפסים סיסמה?", [])).toBe("איך מאפסים סיסמה?");
    expect(runChat).not.toHaveBeenCalled();
  });

  it("falls back to the original question when the AI fails", async () => {
    runChat.mockRejectedValue(new Error("AI request failed (502)"));
    const history = [{ role: "user" as const, content: "שאלה קודמת" }];
    expect(await rewriteQuestion("ומה עם זה?", history)).toBe("ומה עם זה?");
  });
});

describe("askDetailed", () => {
  it("rewrites with the follow-up task, answers with the answer task, records usage", async () => {
    runChat
      .mockResolvedValueOnce(chatReply("איך מאפסים סיסמה?", "gpt-6-luna"))
      .mockResolvedValueOnce(chatReply("לוחצים על שכחתי סיסמה. [1]", "gpt-6-luna"));
    const trace = newTrace();

    const details = await askDetailed(
      {
        question: "ואיך מאפסים?",
        history: [
          { role: "user", content: "שכחתי סיסמה" },
          { role: "assistant", content: "אפשר לאפס אותה. [1]" },
        ],
      },
      trace
    );

    const [rewrite, answer] = runChat.mock.calls;
    expect(rewrite![0].task).toBe("virtual-support.rewrite-followup");
    expect(answer![0].task).toBe("virtual-support.answer");
    for (const [request, ctx] of runChat.mock.calls) {
      expect(ctx).toEqual({ toolId: "virtual-support" });
      expect(request).not.toHaveProperty("model");
      expect(request).not.toHaveProperty("temperature");
    }
    // Old answers lose their [n] markers before going back to the model.
    expect(answer![0].messages[1].content).toBe("אפשר לאפס אותה.");

    expect(details.outcome).toBe("answered");
    expect(details.searchQuery).toBe("איך מאפסים סיסמה?");
    expect(details.result.cited).toBe(true);
    expect(details.result.sources[0]?.title).toBe("איפוס סיסמה");
    expect(trace.usage.map((u) => [u.stage, u.model])).toEqual([
      ["rewrite", "gpt-6-luna"],
      ["embed", "text-embedding-3-small"],
      ["answer", "gpt-6-luna"],
    ]);
  });

  it("throws when the answer call fails", async () => {
    runChat.mockRejectedValue(new Error("AI request failed (502): AI service is temporarily unavailable"));
    await expect(askDetailed({ question: "איך מאפסים סיסמה?" })).rejects.toThrow("502");
  });
});
