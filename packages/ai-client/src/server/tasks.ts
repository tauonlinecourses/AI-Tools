/**
 * Every AI task the tools run, with the settings the server sends for it.
 * Callers name a task; they never pick the model or sampling settings.
 * This file is browser-safe (no SDK, no env) so callers can import TaskId.
 */

export type ChatModel = "gpt-6-luna";

/** Strict JSON Schema: every property required, no additional properties. */
export type JsonSchema = {
  type: string;
  properties?: Record<string, JsonSchema>;
  items?: JsonSchema;
  required?: readonly string[];
  additionalProperties?: false;
  description?: string;
};

export type TaskOutput =
  | { type: "text" }
  /** The provider forces output to match `schema` (OpenAI structured outputs). */
  | { type: "json"; name: string; schema: JsonSchema };

function strictObject(properties: Record<string, JsonSchema>): JsonSchema {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

const str: JsonSchema = { type: "string" };
const int: JsonSchema = { type: "integer" };

export type TaskConfig = {
  /** Tool ids (the route's `toolId`) allowed to run this task. */
  toolIds: readonly string[];
  model: ChatModel;
  temperature?: number;
  output: TaskOutput;
};

export const TASKS = {
  "tau-support.draft-answer": {
    toolIds: ["tau-support"],
    model: "gpt-6-luna",
    temperature: 0.2,
    output: { type: "text" },
  },
  "tau-support.rewrite-query": {
    toolIds: ["tau-support"],
    model: "gpt-6-luna",
    temperature: 0.1,
    output: { type: "text" },
  },
  "tau-support.suggest-questions": {
    toolIds: ["tau-support"],
    model: "gpt-6-luna",
    temperature: 0.4,
    output: {
      type: "json",
      name: "suggested_questions",
      schema: strictObject({ questions: { type: "array", items: str } }),
    },
  },
  "tau-support.categorize-questions": {
    toolIds: ["tau-support"],
    model: "gpt-6-luna",
    temperature: 0.1,
    output: {
      type: "json",
      name: "question_categories",
      schema: strictObject({
        names: { type: "array", items: strictObject({ i: int, name: str }) },
      }),
    },
  },
  "video-curator.segment-transcript": {
    toolIds: ["video-curator"],
    model: "gpt-6-luna",
    temperature: 0,
    output: {
      type: "json",
      name: "transcript_sections",
      schema: strictObject({
        sections: {
          type: "array",
          items: strictObject({
            id: int,
            title: str,
            description: str,
            startIndex: int,
            endIndex: int,
          }),
        },
      }),
    },
  },
  "virtual-support.rewrite-followup": {
    toolIds: ["virtual-support"],
    model: "gpt-6-luna",
    temperature: 0,
    output: { type: "text" },
  },
  "virtual-support.answer": {
    toolIds: ["virtual-support"],
    model: "gpt-6-luna",
    temperature: 0.1,
    output: { type: "text" },
  },
  /** Drupal Helper Page QA: definite spelling, grammar and punctuation mistakes. */
  "drupal-tool.proofread": {
    toolIds: ["drupal-tool"],
    model: "gpt-6-luna",
    temperature: 0,
    output: {
      type: "json",
      name: "proofread_issues",
      schema: strictObject({
        issues: {
          type: "array",
          items: strictObject({
            blockId: str,
            quote: str,
            suggestion: str,
            kind: { type: "string", description: "spelling | grammar | punctuation | wording" },
            confidence: { type: "string", description: "high | medium | low" },
            explanation: str,
          }),
        },
      }),
    },
  },
  /** Drupal Helper Page QA: does each link open the page its text promises. */
  "drupal-tool.link-match": {
    toolIds: ["drupal-tool"],
    model: "gpt-6-luna",
    temperature: 0,
    output: {
      type: "json",
      name: "link_verdicts",
      schema: strictObject({
        verdicts: {
          type: "array",
          items: strictObject({
            id: str,
            verdict: { type: "string", description: "match | unclear | mismatch" },
            reason: str,
          }),
        },
      }),
    },
  },
  /** Drupal Helper Page QA: plain-language requirements in a page spec vs the live page. */
  "drupal-tool.spec-compare": {
    toolIds: ["drupal-tool"],
    model: "gpt-6-luna",
    temperature: 0,
    output: {
      type: "json",
      name: "spec_requirements",
      schema: strictObject({
        requirements: {
          type: "array",
          items: strictObject({
            quote: str,
            status: { type: "string", description: "met | not_met | unclear" },
            evidence: str,
          }),
        },
      }),
    },
  },
  /** Template task for apps/tool-starter; rename together with TOOL_ID. */
  "tool-starter.example": {
    toolIds: ["your-tool-id"],
    model: "gpt-6-luna",
    output: { type: "text" },
  },
} as const satisfies Record<string, TaskConfig>;

export type TaskId = keyof typeof TASKS;

export function getTask(id: unknown): TaskConfig | null {
  if (typeof id !== "string" || !Object.prototype.hasOwnProperty.call(TASKS, id)) {
    return null;
  }
  return TASKS[id as TaskId];
}
