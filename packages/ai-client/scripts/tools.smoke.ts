/**
 * Live check that every AI feature still works end to end: the real tool code
 * (prompts and parsers) → runChat → task registry → OpenAI. Only retrieval and
 * Supabase are stubbed, so no database is touched.
 *
 *   pnpm --filter @workspace/ai-client smoke            # SMOKE_LABEL=before|after to name the run
 *
 * Writes packages/ai-client/smoke-results/<label>-<time>.json (git-ignored)
 * with each task's output, latency and tokens, to compare runs.
 */
import fs from "node:fs";
import { afterAll, describe, expect, it, vi } from "vitest";

// ── stubs ────────────────────────────────────────────────────────────────────
const state = vi.hoisted(() => ({ toolId: "" }));

// Browser callers' aiChat → the in-process chat, as the given tool.
vi.mock("../src/client.ts", async () => {
  const { runChat } = await import("../src/server");
  return {
    aiChat: async (options: Parameters<typeof runChat>[0]) =>
      (await runChat(options, { toolId: state.toolId })).content,
  };
});

const infoDocHit = {
  id: "h1",
  sourceId: "s1",
  sourceType: "info_doc" as const,
  content:
    "הגשת מטלה: נכנסים לעמוד המטלה בקורס, לוחצים על 'הוספת הגשה', מעלים את הקובץ ולוחצים 'שמירת שינויים'. ניתן לערוך הגשה עד מועד ההגשה.",
  questionSnippet: "איך מגישים מטלה?",
  questionTitle: "איך מגישים מטלה?",
  questionBody: "",
  answerSnippet: "לוחצים על 'הוספת הגשה' ומעלים את הקובץ.",
  metadata: {},
  lang: "he",
  courseId: null,
  courseName: null,
  similarity: 0.82,
  answeredAt: null,
};
vi.mock("../../../apps/tau-support/src/lib/kbSearch.ts", () => ({
  findSimilarQa: async () => ({ ok: true, hits: [infoDocHit] }),
  threadQuestionText: (t: { title?: string }) => t.title ?? "",
}));
vi.mock("../../../apps/tau-support/src/lib/supabase.ts", () => ({ supabase: null }));

vi.mock("../../../apps/virtual-support/server/embedCore.ts", () => ({
  EMBED_MODEL: "text-embedding-3-small",
  embedTexts: async () => ({ embeddings: [[0.1]], tokens: 0 }),
}));
vi.mock("../../../apps/virtual-support/server/vsSupabase.ts", () => ({
  createVsServiceClient: () => ({
    rpc: async () => ({
      data: [
        {
          id: "c1",
          document_id: "d1",
          chunk_index: 0,
          content: "איפוס סיסמה במודל: בעמוד הכניסה לוחצים 'שכחתי סיסמה', מזינים את כתובת הדוא\"ל ופועלים לפי הקישור שנשלח.",
          similarity: 0.88,
          keyword_rank: 1,
          rrf_score: 0.05,
        },
      ],
      error: null,
    }),
    from: () => ({
      select: () => ({
        in: async () => ({
          data: [
            {
              id: "d1",
              title: "איפוס סיסמה במודל",
              body: "<p>בעמוד הכניסה לוחצים 'שכחתי סיסמה', מזינים את כתובת הדוא\"ל ופועלים לפי הקישור שנשלח.</p>",
              folder_id: null,
            },
          ],
          error: null,
        }),
      }),
    }),
  }),
}));

// ── results ──────────────────────────────────────────────────────────────────
type Row = { check: string; ok: boolean; ms: number; output: unknown };
const rows: Row[] = [];

async function record<T>(check: string, run: () => Promise<T>, ok: (v: T) => boolean): Promise<T> {
  const started = Date.now();
  const value = await run();
  const row = { check, ok: ok(value), ms: Date.now() - started, output: value };
  rows.push(row);
  return value;
}

afterAll(() => {
  const dir = new URL("../smoke-results/", import.meta.url);
  fs.mkdirSync(dir, { recursive: true });
  const file = new URL(`${process.env.SMOKE_LABEL}-${Date.now()}.json`, dir);
  fs.writeFileSync(file, JSON.stringify(rows, null, 2));
  console.log(`smoke results: ${file.pathname}`);
  console.table(rows.map(({ check, ok, ms }) => ({ check, ok, ms })));
});

const hasKey = Boolean(process.env.OPENAI_API_KEY);

// ── checks ───────────────────────────────────────────────────────────────────
describe.skipIf(!hasKey)("AI tools, live", () => {
  it("video-curator: segments a transcript into valid sections", async () => {
    state.toolId = "video-curator";
    const { segmentTranscript } = await import("../../../apps/video-curator/src/lib/segmentTranscript");
    const lines = [
      "Welcome to this lesson about spreadsheets.",
      "First we will open a new workbook.",
      "Click File, then New, then Blank workbook.",
      "Now let's type some numbers into column A.",
      "Next we will learn the SUM function.",
      "Type equals SUM and select the cells.",
      "Press Enter to see the total.",
      "Now let's make a chart from this data.",
      "Select the cells and click Insert, Chart.",
      "Choose a column chart.",
      "That's all for today.",
      "In the next lesson we will cover formatting.",
    ];
    const items = lines.map((text, i) => ({ index: i + 1, startTime: i * 5, endTime: i * 5 + 5, text }));
    const result = await record(
      "video-curator.segment-transcript",
      () => segmentTranscript(items),
      (r) => !r.usedFallback && r.sections.reduce((n, s) => n + s.items.length, 0) === items.length
    );
    expect(result.usedFallback).toBe(false);
  });

  it("tau-support: drafts an answer from the knowledge base", async () => {
    state.toolId = "tau-support";
    const { draftAnswerForQuestion } = await import("../../../apps/tau-support/src/lib/draftAnswer");
    const result = await record(
      "tau-support.draft-answer",
      () => draftAnswerForQuestion("איך אני מגיש את המטלה הראשונה בקורס?"),
      (r) => r.ok && Boolean(r.draft)
    );
    expect(result.ok).toBe(true);
    expect(result.draft).toBeTruthy();
  });

  it("tau-support: suggests questions for an info doc", async () => {
    state.toolId = "tau-support";
    const { suggestInfoDocQuestions } = await import("../../../apps/tau-support/src/lib/suggestInfoDocQuestions");
    const result = await record(
      "tau-support.suggest-questions",
      () =>
        suggestInfoDocQuestions({
          title: "הגשת מטלות",
          body: "<p>נכנסים לעמוד המטלה, לוחצים על 'הוספת הגשה', מעלים קובץ ושומרים. אפשר לערוך עד מועד ההגשה.</p>",
        }),
      (r) => r.ok && (r.questions?.length ?? 0) > 0
    );
    expect(result.questions?.length).toBeGreaterThan(0);
  });

  it("tau-support: rewrites a long paste into a search question", async () => {
    const { rewriteQuestionForRetrieval } = await import("../../../apps/tau-support/src/lib/rewriteRetrievalQuery");
    const result = await record(
      "tau-support.rewrite-query",
      () =>
        rewriteQuestionForRetrieval(
          "שלום רב, אני סטודנטית בקורס מבוא לסטטיסטיקה ורציתי לשאול כי כבר יומיים אני מנסה לצפות בסרטון של שיעור שלוש והוא פשוט לא עולה לי בכלל, ניסיתי גם מהטלפון. תודה מראש"
        ),
      (r) => typeof r === "string" && r.length > 0 && r.length < 300
    );
    expect(result).toBeTruthy();
  });

  it("tau-support: sorts forum questions into fixed categories", async () => {
    const { categorizeBatch } = await import("../../../apps/tau-support/server/questionDashboard");
    const thread = (id: string, title: string, body: string) => ({
      campus_thread_id: id,
      course_id: "c1",
      title,
      body_text: body,
      created_at: null,
      no_answer_needed: false,
    });
    const result = await record(
      "tau-support.categorize-questions",
      async () =>
        Object.fromEntries(
          await categorizeBatch([
            thread("t1", "הסרטון לא נטען", "בשיעור 2 הסרטון נתקע ואין קול"),
            thread("t2", "לא קיבלתי תעודה", "סיימתי את הקורס ואין לי תעודה"),
            thread("t3", "הכתוביות לא בעברית", "איך משנים שפת כתוביות?"),
          ])
        ),
      (r) => Object.keys(r).length === 3
    );
    expect(Object.keys(result)).toHaveLength(3);
    expect(result.t1).toBe("סרטונים ווידאו");
  });

  it("virtual-support: answers a follow-up with a citation", async () => {
    const { askDetailed } = await import("../../../apps/virtual-support/server/askHandler");
    const result = await record(
      "virtual-support.rewrite-followup + answer",
      () =>
        askDetailed({
          question: "ואיך מאפסים אותה?",
          history: [
            { role: "user", content: "שכחתי את הסיסמה למודל" },
            { role: "assistant", content: "אפשר לאפס את הסיסמה מעמוד הכניסה." },
          ],
        }),
      (r) => r.outcome === "answered" && r.result.cited
    );
    expect(result.outcome).toBe("answered");
  });

  it("drupal-tool: proofreads Hebrew and finds planted typos", async () => {
    const { runQaAction } = await import("../../../apps/hub/server/drupalQa/handler");
    const result = (await record(
      "drupal-tool.proofread",
      () =>
        runQaAction({
          action: "proofread",
          blocks: [
            { id: "b1", text: "הסדנא מיועדת למרצים שרוצים לשפר את ההוראה בכיתה ולהכיר כלים חדשים." },
            { id: "b2", text: "בסדנה נלמד כיצד לבנות מערך שיעור יעיל ולשלב בו פעילויות למידה פעילהה." },
            { id: "b3", text: "ההרשמה נפתחת בתחילת הסמסטר ומספר המקומות מוגבל." },
          ],
        }) as Promise<{ issues: { blockId: string; quote: string }[] }>,
      (r) => r.issues.some((i) => i.blockId === "b2" && i.quote.includes("פעילהה")),
    )) as { issues: { blockId: string; quote: string }[] };
    expect(result.issues.some((i) => i.quote.includes("פעילהה"))).toBe(true);
    expect(result.issues.filter((i) => i.blockId === "b3")).toEqual([]);
  });

  it("drupal-tool: flags a link that opens the wrong page", async () => {
    const { runQaAction } = await import("../../../apps/hub/server/drupalQa/handler");
    const result = (await record(
      "drupal-tool.link-match",
      () =>
        runQaAction({
          action: "link-match",
          pairs: [
            { id: "l1", linkText: "מדריך לתצפית עמיתים", context: "להורדת מדריך לתצפית עמיתים לחצו כאן", targetTitle: "צור קשר | מרכז לחדשנות בהוראה", targetH1: "צור קשר" },
            { id: "l2", linkText: "הסדנאות שלנו", context: "", targetTitle: "סדנאות לסגל | מרכז לחדשנות בהוראה", targetH1: "סדנאות לסגל" },
          ],
        }) as Promise<{ verdicts: { id: string; verdict: string }[] }>,
      (r) => r.verdicts.find((v) => v.id === "l1")?.verdict === "mismatch",
    )) as { verdicts: { id: string; verdict: string }[] };
    expect(result.verdicts.find((v) => v.id === "l1")?.verdict).toBe("mismatch");
    expect(result.verdicts.find((v) => v.id === "l2")?.verdict).toBe("match");
  });

  it("drupal-tool: checks spec requirements against the page", async () => {
    const { runQaAction } = await import("../../../apps/hub/server/drupalQa/handler");
    const result = (await record(
      "drupal-tool.spec-compare",
      () =>
        runQaAction({
          action: "spec-compare",
          spec: "כותרת: תצפית עמיתים\nבסוף העמוד יש כפתור 'להרשמה' שמוביל לטופס ההרשמה (forms.office.com).\nיש להוסיף את כתובת המייל של המרכז.",
          page: {
            title: "תצפית עמיתים",
            headings: ["h1: תצפית עמיתים"],
            blocks: ["תצפית עמיתים היא כלי לשיפור ההוראה."],
            links: [{ text: "להרשמה", href: "https://innovative-learning.tau.ac.il/contact" }],
            images: [],
          },
        }) as Promise<{ requirements: { status: string }[] }>,
      (r) => r.requirements.some((q) => q.status === "not_met"),
    )) as { requirements: { status: string }[] };
    expect(result.requirements.some((q) => q.status === "not_met")).toBe(true);
  });

  it("tool-starter: example task answers", async () => {
    const { runChat } = await import("../src/server");
    const result = await record(
      "tool-starter.example",
      () => runChat({ task: "tool-starter.example", messages: [{ role: "user", content: "Say hello in one word." }] }, { toolId: "your-tool-id" }),
      (r) => r.content.trim().length > 0
    );
    expect(result.content.trim()).not.toBe("");
  });
});
