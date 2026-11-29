/**
 * Every tau-support AI call names its task and turns canned model output
 * into the right result. The AI itself is mocked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SimilarQaHit } from "./kbSearch.js";

const aiChat = vi.hoisted(() => vi.fn<(options: Record<string, unknown>) => Promise<string>>());
const runChat = vi.hoisted(() => vi.fn());
const findSimilarQa = vi.hoisted(() => vi.fn());

vi.mock("@workspace/ai-client/client", () => ({ aiChat }));
vi.mock("@workspace/ai-client/server", () => ({ runChat }));
vi.mock("./kbSearch.js", () => ({
  findSimilarQa,
  threadQuestionText: (t: { title?: string }) => t.title ?? "",
}));

const { draftAnswerForQuestion, DRAFT_REFUSAL_SENTENCE } = await import("./draftAnswer");
const { suggestInfoDocQuestions } = await import("./suggestInfoDocQuestions");
const { rewriteQuestionForRetrieval } = await import("./rewriteRetrievalQuery");

function hit(overrides: Partial<SimilarQaHit> = {}): SimilarQaHit {
  return {
    id: "h1",
    sourceId: "s1",
    sourceType: "info_doc",
    content: "כדי להגיש מטלה לוחצים על הגשה.",
    questionSnippet: "איך מגישים מטלה?",
    questionTitle: "איך מגישים מטלה?",
    questionBody: "",
    answerSnippet: "לוחצים על הגשה.",
    metadata: {},
    lang: "he",
    courseId: null,
    courseName: null,
    similarity: 0.9,
    answeredAt: null,
    ...overrides,
  };
}

function expectTaskOnly(options: Record<string, unknown>, task: string) {
  expect(options.task).toBe(task);
  expect(options).not.toHaveProperty("model");
  expect(options).not.toHaveProperty("temperature");
  expect(options).not.toHaveProperty("responseFormat");
}

beforeEach(() => {
  aiChat.mockReset();
  runChat.mockReset();
  findSimilarQa.mockReset();
});

describe("draftAnswerForQuestion", () => {
  it("drafts with the draft-answer task and wraps the body", async () => {
    findSimilarQa.mockResolvedValue({ ok: true, hits: [hit()] });
    aiChat.mockResolvedValue("לוחצים על כפתור ההגשה.");

    const result = await draftAnswerForQuestion("איך מגישים מטלה?");

    expectTaskOnly(aiChat.mock.calls[0]![0], "tau-support.draft-answer");
    expect(result.ok).toBe(true);
    expect(result.draft).toContain("לוחצים על כפתור ההגשה.");
    expect(result.sources?.[0]?.sourceType).toBe("info_doc");
  });

  it("reports a refusal when the model returns the refusal sentence", async () => {
    findSimilarQa.mockResolvedValue({ ok: true, hits: [hit()] });
    aiChat.mockResolvedValue(DRAFT_REFUSAL_SENTENCE);

    const result = await draftAnswerForQuestion("איך מגישים מטלה?");
    expect(result).toMatchObject({ ok: true, refused: true });
  });

  it("does not call the AI when no hit clears the confidence gate", async () => {
    findSimilarQa.mockResolvedValue({ ok: true, hits: [hit({ similarity: 0.1 })] });
    const result = await draftAnswerForQuestion("איך מגישים מטלה?");
    expect(aiChat).not.toHaveBeenCalled();
    expect(result.refused).toBe(true);
  });

  it("returns the error message when the AI call fails", async () => {
    findSimilarQa.mockResolvedValue({ ok: true, hits: [hit()] });
    aiChat.mockRejectedValue(new Error("AI request failed (502)"));
    const result = await draftAnswerForQuestion("איך מגישים מטלה?");
    expect(result).toMatchObject({ ok: false, message: "AI request failed (502)" });
  });
});

describe("suggestInfoDocQuestions", () => {
  it("uses the suggest-questions task and parses the questions JSON", async () => {
    findSimilarQa.mockResolvedValue({ ok: true, hits: [hit({ sourceType: "qa_pair" })] });
    aiChat.mockResolvedValue(
      JSON.stringify({ questions: ["איך מגישים מטלה?", "איפה כפתור ההגשה?"] })
    );

    const result = await suggestInfoDocQuestions({ title: "הגשת מטלות", body: "<p>הסבר</p>" });

    expectTaskOnly(aiChat.mock.calls[0]![0], "tau-support.suggest-questions");
    expect(result.ok).toBe(true);
    expect(result.questions).toEqual(["איך מגישים מטלה?", "איפה כפתור ההגשה?"]);
  });

  it("fails politely when the model returns no questions", async () => {
    findSimilarQa.mockResolvedValue({ ok: true, hits: [] });
    aiChat.mockResolvedValue("{}");
    const result = await suggestInfoDocQuestions({ title: "הגשת מטלות", body: "" });
    expect(result.ok).toBe(false);
  });
});

describe("rewriteQuestionForRetrieval", () => {
  const longPaste =
    "שלום רב, אני סטודנטית בקורס ורציתי לשאול כי כבר יומיים אני מנסה לצפות בסרטון של שיעור שלוש והוא פשוט לא עולה לי בכלל, תודה מראש";

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("on the server, runs the rewrite task in-process as tau-support", async () => {
    runChat.mockResolvedValue({ content: "למה הסרטון בשיעור 3 לא נטען?" });

    const result = await rewriteQuestionForRetrieval(longPaste);

    const [request, ctx] = runChat.mock.calls[0]!;
    expect(ctx).toEqual({ toolId: "tau-support" });
    expectTaskOnly(request, "tau-support.rewrite-query");
    expect(result).toBe("למה הסרטון בשיעור 3 לא נטען?");
  });

  it("in the browser, calls /api/chat through aiChat", async () => {
    vi.stubGlobal("window", {});
    aiChat.mockResolvedValue("למה הסרטון בשיעור 3 לא נטען?");

    const result = await rewriteQuestionForRetrieval(longPaste);

    expect(runChat).not.toHaveBeenCalled();
    expectTaskOnly(aiChat.mock.calls[0]![0], "tau-support.rewrite-query");
    expect(result).toBe("למה הסרטון בשיעור 3 לא נטען?");
  });

  it("skips the model for short questions and returns null on failure", async () => {
    expect(await rewriteQuestionForRetrieval("איך מגישים מטלה?")).toBe("איך מגישים מטלה?");
    expect(runChat).not.toHaveBeenCalled();

    runChat.mockRejectedValue(new Error("down"));
    expect(await rewriteQuestionForRetrieval(longPaste)).toBeNull();
  });
});
