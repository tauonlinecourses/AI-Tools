/**
 * Provider-neutral chat core: request validation, task lookup, tool access,
 * size limits and metrics. The provider module does the actual call.
 */
import { getTask, type TaskId } from "./tasks";
import type { ChatUsage, Message } from "./types";
import { hasProviderKey, MISSING_KEY_MESSAGE, ProviderError, providerChat } from "./providers/openai";

export type ChatRequest = {
  task: TaskId;
  messages: Message[];
  systemPrompt?: string;
};

export type ChatResult = {
  content: string;
  /** Null when the provider omits token counts. */
  usage: ChatUsage | null;
  task: TaskId;
  model: string;
};

export type ChatContext = {
  /** Tool id of the route (or server code) making the call. */
  toolId: string;
};

export type ChatOutcome =
  | { ok: true; result: ChatResult }
  | { ok: false; status: number; error: string };

const MAX_TOKENS = 4096;
const MAX_MESSAGES = 40;
const MAX_CHARS_PER_MESSAGE = 16_000;
const MAX_TOTAL_CHARS = 64_000;

/** Fields callers used to send; the task decides them now. */
const TASK_OWNED_FIELDS = ["model", "temperature", "responseFormat"] as const;

function fail(status: number, error: string): ChatOutcome {
  return { ok: false, status, error };
}

function validateMessages(
  messages: unknown[],
  systemPrompt: string | undefined
): ChatOutcome | null {
  if (messages.length === 0) {
    return fail(400, "messages must be a non-empty array");
  }
  if (messages.length > MAX_MESSAGES) {
    return fail(413, `Too many messages (max ${MAX_MESSAGES})`);
  }

  let totalChars = systemPrompt ? systemPrompt.length : 0;
  for (const msg of messages) {
    if (!msg || typeof msg !== "object") {
      return fail(400, "each message must be an object");
    }
    const content = (msg as { content?: unknown }).content;
    if (typeof content !== "string") {
      return fail(400, "each message content must be a string");
    }
    if (content.length > MAX_CHARS_PER_MESSAGE) {
      return fail(413, `Message too long (max ${MAX_CHARS_PER_MESSAGE} chars)`);
    }
    totalChars += content.length;
  }

  if (systemPrompt && systemPrompt.length > MAX_CHARS_PER_MESSAGE) {
    return fail(413, `systemPrompt too long (max ${MAX_CHARS_PER_MESSAGE} chars)`);
  }
  if (totalChars > MAX_TOTAL_CHARS) {
    return fail(413, `Payload too large (max ${MAX_TOTAL_CHARS} chars across messages)`);
  }
  return null;
}

function logChatMetric(fields: {
  status: number;
  task: string;
  toolId: string;
  model: string;
  messageCount: number;
  latencyMs: number;
  code?: unknown;
}): void {
  // Vercel captures stdout. Never log prompt contents.
  const { code, ...rest } = fields;
  console.log(JSON.stringify({ event: "ai_chat", ...rest, ...(code ? { code } : {}) }));
}

/** Validates and runs one chat request. Never throws for request or provider errors. */
export async function executeChat(body: unknown, ctx: ChatContext): Promise<ChatOutcome> {
  if (!body || typeof body !== "object") {
    return fail(400, "JSON object body required");
  }
  const { task: taskId, messages, systemPrompt } = body as Partial<ChatRequest>;

  if (!Array.isArray(messages)) {
    return fail(400, "messages must be an array");
  }
  const stale = TASK_OWNED_FIELDS.filter((field) => field in body);
  if (stale.length > 0) {
    return fail(400, `${stale.join(", ")} must not be sent: the task sets them`);
  }
  const task = getTask(taskId);
  if (!task) {
    return fail(400, "Unknown task");
  }
  if (!ctx.toolId || !task.toolIds.includes(ctx.toolId)) {
    return fail(403, "This tool may not run that task");
  }
  if (systemPrompt !== undefined && typeof systemPrompt !== "string") {
    return fail(400, "systemPrompt must be a string");
  }

  const sizeError = validateMessages(messages, systemPrompt);
  if (sizeError) return sizeError;

  if (!hasProviderKey()) {
    return fail(500, MISSING_KEY_MESSAGE);
  }

  const started = Date.now();
  const metric = {
    task: taskId as string,
    toolId: ctx.toolId,
    model: task.model,
    messageCount: messages.length,
  };
  try {
    const { content, usage } = await providerChat({
      model: task.model,
      systemPrompt,
      messages: messages as Message[],
      temperature: "temperature" in task ? task.temperature : undefined,
      jsonSchema:
        task.output.type === "json"
          ? { name: task.output.name, schema: task.output.schema }
          : undefined,
      maxTokens: MAX_TOKENS,
    });
    logChatMetric({ ...metric, status: 200, latencyMs: Date.now() - started });
    return {
      ok: true,
      result: { content, usage, task: taskId as TaskId, model: task.model },
    };
  } catch (err) {
    const status = err instanceof ProviderError ? err.status : 502;
    logChatMetric({
      ...metric,
      status,
      latencyMs: Date.now() - started,
      code: err instanceof ProviderError ? err.code : undefined,
    });
    return fail(status, err instanceof ProviderError ? err.message : "AI service is temporarily unavailable");
  }
}

/** Web `Request` → `Response` entry used by the Vercel bridge and dev servers. */
export async function handler(request: Request, ctx: ChatContext): Promise<Response> {
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const outcome = await executeChat(body, ctx);
  return outcome.ok
    ? Response.json(outcome.result)
    : Response.json({ error: outcome.error }, { status: outcome.status });
}
