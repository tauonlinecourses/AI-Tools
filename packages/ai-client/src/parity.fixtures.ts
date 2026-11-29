/**
 * One case per AI task, with the settings each call site sent before the
 * task registry existed (`legacy`). parity.test.ts snapshots the exact OpenAI
 * request each case produces, so a refactor that changes what reaches OpenAI
 * fails the test.
 */
export type ParityCase = {
  task: string;
  toolId: string;
  legacy: {
    model?: string;
    temperature?: number;
    responseFormat?: { type: "text" | "json_object" };
  };
  systemPrompt: string;
  messages: { role: "user" | "assistant"; content: string }[];
};

export const PARITY_CASES: ParityCase[] = [
  {
    task: "tau-support.draft-answer",
    toolId: "tau-support",
    legacy: { temperature: 0.2 },
    systemPrompt: "draft-answer system prompt",
    messages: [{ role: "user", content: "שאלת הסטודנט: איך מגישים מטלה?" }],
  },
  {
    task: "tau-support.rewrite-query",
    toolId: "tau-support",
    legacy: { temperature: 0.1 },
    systemPrompt: "rewrite-query system prompt",
    messages: [{ role: "user", content: "הודעת הסטודנט:\nהי, הסרטון לא נטען" }],
  },
  {
    task: "tau-support.suggest-questions",
    toolId: "tau-support",
    legacy: { temperature: 0.4, responseFormat: { type: "json_object" } },
    systemPrompt: "suggest-questions system prompt",
    messages: [{ role: "user", content: "כותרת: הגשת מטלות" }],
  },
  {
    task: "tau-support.categorize-questions",
    toolId: "tau-support",
    legacy: {
      model: "gpt-4o-mini",
      temperature: 0.1,
      responseFormat: { type: "json_object" },
    },
    systemPrompt: "categorize-questions system prompt",
    messages: [{ role: "user", content: "0: הסרטון לא נטען\n1: תודה רבה" }],
  },
  {
    task: "video-curator.segment-transcript",
    toolId: "video-curator",
    legacy: {
      model: "gpt-4o-mini",
      temperature: 0,
      responseFormat: { type: "json_object" },
    },
    systemPrompt: "You are a transcript segmentation engine. You only output valid JSON.",
    messages: [{ role: "user", content: "[1] hello\n[2] world" }],
  },
  {
    task: "virtual-support.rewrite-followup",
    toolId: "virtual-support",
    legacy: { model: "gpt-4o-mini", temperature: 0 },
    systemPrompt: "rewrite-followup system prompt",
    messages: [{ role: "user", content: "היסטוריית השיחה:\n...\n\nשאלת ההמשך:\nומה עם זה?" }],
  },
  {
    task: "virtual-support.answer",
    toolId: "virtual-support",
    legacy: { model: "gpt-4o", temperature: 0.1 },
    systemPrompt: "answer system prompt",
    messages: [
      { role: "user", content: "שאלה קודמת" },
      { role: "assistant", content: "תשובה קודמת" },
      { role: "user", content: "שאלה + הקשר" },
    ],
  },
  {
    task: "drupal-tool.proofread",
    toolId: "drupal-tool",
    legacy: {},
    systemPrompt: "proofread system prompt",
    messages: [{ role: "user", content: '{"blocks":[{"id":"b1","text":"שלום עולם"}],"preferredSpellings":[]}' }],
  },
  {
    task: "drupal-tool.link-match",
    toolId: "drupal-tool",
    legacy: {},
    systemPrompt: "link-match system prompt",
    messages: [{ role: "user", content: '{"links":[{"id":"l1","linkText":"צור קשר","context":"","targetTitle":"צור קשר","targetH1":"צור קשר"}]}' }],
  },
  {
    task: "drupal-tool.spec-compare",
    toolId: "drupal-tool",
    legacy: {},
    systemPrompt: "spec-compare system prompt",
    messages: [{ role: "user", content: '{"spec":"הכפתור מוביל לטופס","page":{}}' }],
  },
  {
    task: "tool-starter.example",
    toolId: "your-tool-id",
    legacy: {},
    systemPrompt: "",
    messages: [{ role: "user", content: "hello" }],
  },
];
