/**
 * Server-side embeddings (text-embedding-3-small, 1536 dims) shared by every
 * tool. kb_chunks and the other stored vectors were indexed with this model:
 * changing it means re-indexing.
 */
import { ProviderError, providerEmbed } from "./providers/openai";

export const EMBED_MODEL = "text-embedding-3-small";
export const EMBED_DIMENSIONS = 1536;
export const EMBED_MAX_BATCH = 32;

export class EmbedError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 500) {
    super(message);
    this.name = "EmbedError";
    this.statusCode = statusCode;
  }
}

export interface EmbedResult {
  embeddings: number[][];
  model: string;
  dimensions: number;
  /** Input tokens billed for this call (0 when the provider omits usage). */
  tokens: number;
}

/** Validates a request body for an `/api/embed` style route. */
export function parseEmbedRequestBody(
  body: unknown
): { texts: string[] } | { error: string } {
  if (!body || typeof body !== "object") {
    return { error: "JSON body required" };
  }
  const texts = (body as { texts?: unknown }).texts;
  if (!Array.isArray(texts)) {
    return { error: "texts must be an array of strings" };
  }
  if (texts.length === 0) {
    return { error: "texts must be a non-empty array" };
  }
  if (texts.length > EMBED_MAX_BATCH) {
    return { error: `texts batch too large (max ${EMBED_MAX_BATCH})` };
  }
  if (!texts.every((t) => typeof t === "string" && t.trim().length > 0)) {
    return { error: "each text must be a non-empty string" };
  }
  return { texts: texts as string[] };
}

export async function embedTexts(texts: string[]): Promise<EmbedResult> {
  if (!Array.isArray(texts) || texts.length === 0) {
    throw new EmbedError("texts must be a non-empty array", 400);
  }
  if (texts.length > EMBED_MAX_BATCH) {
    throw new EmbedError(`texts batch too large (max ${EMBED_MAX_BATCH})`, 400);
  }
  for (const t of texts) {
    if (typeof t !== "string" || !t.trim()) {
      throw new EmbedError("each text must be a non-empty string", 400);
    }
  }

  let result;
  try {
    result = await providerEmbed(
      texts.map((t) => t.trim()),
      EMBED_MODEL,
      EMBED_DIMENSIONS
    );
  } catch (err) {
    if (err instanceof ProviderError) throw new EmbedError(err.message, err.status);
    throw err;
  }

  if (result.embeddings.length !== texts.length) {
    throw new EmbedError("OpenAI returned fewer embeddings than requested");
  }

  return {
    embeddings: result.embeddings,
    model: EMBED_MODEL,
    dimensions: EMBED_DIMENSIONS,
    tokens: result.tokens,
  };
}
