/**
 * The only module that imports the OpenAI SDK or reads OPENAI_API_KEY.
 * Swapping providers means writing another module with these exports.
 */
import OpenAI from "openai";
import type { Message } from "../types";
import type { JsonSchema } from "../tasks";

export type ProviderChatRequest = {
  model: string;
  systemPrompt?: string;
  messages: Message[];
  temperature?: number;
  /** Set for JSON tasks: the output must match this schema. */
  jsonSchema?: { name: string; schema: JsonSchema };
  maxTokens: number;
};

export type ProviderUsage = { inputTokens: number; outputTokens: number };

export type ProviderChatResult = {
  content: string;
  /** Null when the provider omits token counts. */
  usage: ProviderUsage | null;
};

/** Thrown for provider failures. `message` is safe to show; `code` is for logs. */
export class ProviderError extends Error {
  status: number;
  code: unknown;

  constructor(message: string, status: number, code?: unknown) {
    super(message);
    this.name = "ProviderError";
    this.status = status;
    this.code = code;
  }
}

// Read server env at request time without depending on @types/node in consumers.
function getServerEnv(): Record<string, string | undefined> {
  return (
    (globalThis as { process?: { env?: Record<string, string | undefined> } }).process
      ?.env ?? {}
  );
}

/** Callers match on this text (video-curator shows a setup hint). */
export const MISSING_KEY_MESSAGE = "Missing OPENAI_API_KEY on server.";

export function hasProviderKey(): boolean {
  return Boolean(getServerEnv().OPENAI_API_KEY?.trim());
}

function createClient(): OpenAI {
  const apiKey = getServerEnv().OPENAI_API_KEY?.trim();
  if (!apiKey) throw new ProviderError(MISSING_KEY_MESSAGE, 500);
  return new OpenAI({ apiKey }); // server env only — never VITE_*
}

function statusOf(err: unknown): number {
  const status = (err as { status?: unknown })?.status;
  return typeof status === "number" ? status : 500;
}

export async function providerChat(
  req: ProviderChatRequest
): Promise<ProviderChatResult> {
  const client = createClient();
  const messages: Message[] = req.systemPrompt
    ? [{ role: "system", content: req.systemPrompt }, ...req.messages]
    : req.messages;

  try {
    const completion = await client.chat.completions.create({
      model: req.model,
      messages,
      // GPT-6 reasons by default. "none" keeps replies fast, stops reasoning from
      // using up the token limit, and is needed for `temperature` to be accepted.
      reasoning_effort: "none",
      max_completion_tokens: req.maxTokens,
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
      ...(req.jsonSchema
        ? {
            response_format: {
              type: "json_schema" as const,
              json_schema: {
                name: req.jsonSchema.name,
                strict: true,
                schema: req.jsonSchema.schema as Record<string, unknown>,
              },
            },
          }
        : {}),
    });

    return {
      content: completion.choices[0]?.message?.content ?? "",
      usage: completion.usage
        ? {
            inputTokens: completion.usage.prompt_tokens,
            outputTokens: completion.usage.completion_tokens,
          }
        : null,
    };
  } catch (err) {
    const status = statusOf(err);
    // OpenAI's message can quote the API key, so it never leaves the server.
    throw new ProviderError(
      "AI service is temporarily unavailable",
      status === 429 ? 429 : 502,
      (err as { code?: unknown })?.code ?? status
    );
  }
}

export type ProviderEmbedResult = { embeddings: number[][]; tokens: number };

export async function providerEmbed(
  texts: string[],
  model: string,
  dimensions: number
): Promise<ProviderEmbedResult> {
  const client = createClient();
  let response: OpenAI.Embeddings.CreateEmbeddingResponse;
  try {
    response = await client.embeddings.create({ model, input: texts, dimensions });
  } catch (err) {
    // OpenAI's message can quote the API key, so log only status and code.
    const { status, code } = err as { status?: unknown; code?: unknown };
    console.error(JSON.stringify({ event: "embed_failed", status, code }));
    throw new ProviderError("AI service is temporarily unavailable", 502, code);
  }

  const byIndex = [...response.data].sort((a, b) => a.index - b.index);
  return {
    embeddings: byIndex.map((row) => row.embedding),
    tokens: response.usage?.prompt_tokens ?? 0,
  };
}
