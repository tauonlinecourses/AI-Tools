/**
 * Every AI task the tools run, with the settings the server sends for it.
 * Callers name a task; they never pick the model or sampling settings.
 * This file is browser-safe (no SDK, no env) so callers can import TaskId.
 */

export type ChatModel = "gpt-4o" | "gpt-4o-mini";

export type TaskOutput = { type: "text" } | { type: "json" };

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
    model: "gpt-4o",
    temperature: 0.2,
    output: { type: "text" },
  },
  "tau-support.rewrite-query": {
    toolIds: ["tau-support"],
    model: "gpt-4o",
    temperature: 0.1,
    output: { type: "text" },
  },
  "tau-support.suggest-questions": {
    toolIds: ["tau-support"],
    model: "gpt-4o",
    temperature: 0.4,
    output: { type: "json" },
  },
  "tau-support.categorize-questions": {
    toolIds: ["tau-support"],
    model: "gpt-4o-mini",
    temperature: 0.1,
    output: { type: "json" },
  },
  "video-curator.segment-transcript": {
    toolIds: ["video-curator"],
    model: "gpt-4o-mini",
    temperature: 0,
    output: { type: "json" },
  },
  "virtual-support.rewrite-followup": {
    toolIds: ["virtual-support"],
    model: "gpt-4o-mini",
    temperature: 0,
    output: { type: "text" },
  },
  "virtual-support.answer": {
    toolIds: ["virtual-support"],
    model: "gpt-4o",
    temperature: 0.1,
    output: { type: "text" },
  },
  /** Template task for apps/tool-starter; rename together with TOOL_ID. */
  "tool-starter.example": {
    toolIds: ["your-tool-id"],
    model: "gpt-4o",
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
