/**
 * Server entry for `@workspace/ai-client/server`. Never import from browser code.
 */
export { handler, executeChat } from "./server/handler";
export type { ChatRequest, ChatResult, ChatContext, ChatOutcome } from "./server/handler";
export { runChat, AIRequestError } from "./server/runChat";
export { TASKS, getTask } from "./server/tasks";
export type { TaskId, TaskConfig, ChatModel } from "./server/tasks";
export type { Message, ChatUsage } from "./server/types";
export {
  embedTexts,
  parseEmbedRequestBody,
  EmbedError,
  EMBED_MODEL,
  EMBED_DIMENSIONS,
  EMBED_MAX_BATCH,
} from "./server/embed";
export type { EmbedResult } from "./server/embed";
