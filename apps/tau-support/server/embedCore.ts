/**
 * Embeddings now live in `@workspace/ai-client/server` (one copy for every
 * tool). This file stays so existing imports of `./embedCore.js` keep working.
 */
export {
  embedTexts,
  parseEmbedRequestBody,
  EmbedError,
  EMBED_MODEL,
  EMBED_DIMENSIONS,
  EMBED_MAX_BATCH,
} from "@workspace/ai-client/server";
export type { EmbedResult } from "@workspace/ai-client/server";
