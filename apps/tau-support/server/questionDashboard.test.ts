import { beforeEach, describe, expect, it, vi } from "vitest";

const runChat = vi.hoisted(() => vi.fn());
vi.mock("@workspace/ai-client/server", () => ({ runChat }));
vi.mock("../src/lib/supabase.js", () => ({ supabase: null }));

const { categorizeBatch, QUESTION_CATEGORY_PROMPT } = await import("./questionDashboard");
type Thread = Parameters<typeof categorizeBatch>[0][number];

function thread(id: string, title: string): Thread {
  return {
    campus_thread_id: id,
    course_id: "c1",
    title,
    body_text: "",
    created_at: null,
    no_answer_needed: false,
  };
}

beforeEach(() => {
  runChat.mockReset();
});

describe("categorizeBatch", () => {
  it("runs the categorize task in-process as tau-support", async () => {
    runChat.mockResolvedValue({ content: '{"names":[]}' });
    await categorizeBatch([thread("t1", "הסרטון לא נטען")]);

    const [request, ctx] = runChat.mock.calls[0]!;
    expect(ctx).toEqual({ toolId: "tau-support" });
    expect(request.task).toBe("tau-support.categorize-questions");
    expect(request.systemPrompt).toBe(QUESTION_CATEGORY_PROMPT);
    expect(request).not.toHaveProperty("model");
    expect(request).not.toHaveProperty("temperature");
    expect(request.messages[0].content).toContain("0: ");
  });

  it("maps answers to fixed categories and unknown names to the fallback", async () => {
    runChat.mockResolvedValue({
      content: JSON.stringify({
        names: [
          { i: 0, name: "סרטונים ווידאו" },
          { i: 1, name: "קטגוריה שהומצאה" },
        ],
      }),
    });
    const result = await categorizeBatch([thread("t1", "הסרטון לא נטען"), thread("t2", "משהו")]);

    expect(result.get("t1")).toBe("סרטונים ווידאו");
    expect(result.get("t2")).toBe("אחר");
  });

  it("leaves the batch unsorted when the AI call fails", async () => {
    runChat.mockRejectedValue(new Error("AI request failed (502)"));
    const result = await categorizeBatch([thread("t1", "x")]);
    expect(result.size).toBe(0);
  });
});
