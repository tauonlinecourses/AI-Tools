import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AIRequestError, handler, runChat } from "./server";

const openai = vi.hoisted(() => ({
  create: async (_params: unknown): Promise<unknown> => ({
    choices: [{ message: { content: "ok" } }],
    usage: { prompt_tokens: 3, completion_tokens: 5 },
  }),
}));

vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create: (p: unknown) => openai.create(p) } };
  },
}));

const okCreate = openai.create;

function post(body: unknown): Request {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const ctx = { toolId: "your-tool-id" };
const task = "tool-starter.example";
const oneMessage = [{ role: "user", content: "hi" }];

async function errorOf(res: Response): Promise<string> {
  return ((await res.json()) as { error: string }).error;
}

describe("ai-client handler validation", () => {
  beforeEach(() => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });
  afterEach(() => {
    openai.create = okCreate;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("rejects non-POST requests", async () => {
    const res = await handler(new Request("http://localhost/api/chat"), ctx);
    expect(res.status).toBe(405);
  });

  it("rejects invalid JSON", async () => {
    const res = await handler(post("{not json"), ctx);
    expect(res.status).toBe(400);
  });

  it("rejects a missing messages array", async () => {
    const res = await handler(post({ task }), ctx);
    expect(res.status).toBe(400);
  });

  it("rejects an empty messages array", async () => {
    const res = await handler(post({ task, messages: [] }), ctx);
    expect(res.status).toBe(400);
  });

  it("rejects an unknown or missing task", async () => {
    for (const body of [{ messages: oneMessage }, { task: "nope", messages: oneMessage }]) {
      const res = await handler(post(body), ctx);
      expect(res.status).toBe(400);
      expect(await errorOf(res)).toContain("Unknown task");
    }
  });

  it("does not treat Object.prototype keys as tasks", async () => {
    const res = await handler(post({ task: "toString", messages: oneMessage }), ctx);
    expect(res.status).toBe(400);
  });

  it("rejects callers that still send model, temperature or responseFormat", async () => {
    for (const extra of [
      { model: "gpt-4o" },
      { temperature: 0.5 },
      { responseFormat: { type: "json_object" } },
    ]) {
      const res = await handler(post({ task, messages: oneMessage, ...extra }), ctx);
      expect(res.status).toBe(400);
      expect(await errorOf(res)).toContain("the task sets them");
    }
  });

  it("rejects a task registered for another tool", async () => {
    const res = await handler(
      post({ task: "virtual-support.answer", messages: oneMessage }),
      { toolId: "tau-support" }
    );
    expect(res.status).toBe(403);
  });

  it("rejects a call without a toolId", async () => {
    const res = await handler(post({ task, messages: oneMessage }), { toolId: "" });
    expect(res.status).toBe(403);
  });

  it("rejects too many messages", async () => {
    const messages = Array.from({ length: 41 }, () => ({ role: "user", content: "x" }));
    const res = await handler(post({ task, messages }), ctx);
    expect(res.status).toBe(413);
  });

  it("rejects a single oversized message", async () => {
    const res = await handler(
      post({ task, messages: [{ role: "user", content: "x".repeat(16_001) }] }),
      ctx
    );
    expect(res.status).toBe(413);
  });

  it("rejects an oversized systemPrompt and total payload", async () => {
    const longPrompt = await handler(
      post({ task, messages: oneMessage, systemPrompt: "x".repeat(16_001) }),
      ctx
    );
    expect(longPrompt.status).toBe(413);

    const messages = Array.from({ length: 5 }, () => ({ role: "user", content: "x".repeat(15_000) }));
    const total = await handler(post({ task, messages }), ctx);
    expect(total.status).toBe(413);
  });

  it("rejects non-string message content", async () => {
    const res = await handler(post({ task, messages: [{ role: "user", content: 42 }] }), ctx);
    expect(res.status).toBe(400);
  });

  it("returns content, usage, task and model", async () => {
    const res = await handler(post({ task, messages: oneMessage }), ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      content: "ok",
      usage: { inputTokens: 3, outputTokens: 5 },
      task,
      model: "gpt-6-luna",
    });
  });

  it("returns null usage when the provider omits it", async () => {
    openai.create = async () => ({ choices: [{ message: { content: "ok" } }] });
    const res = await handler(post({ task, messages: oneMessage }), ctx);
    expect(((await res.json()) as { usage: unknown }).usage).toBeNull();
  });

  it("logs task and toolId but never prompt text", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await handler(post({ task, messages: [{ role: "user", content: "secret prompt" }] }), ctx);
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).toContain(task);
    expect(logged).toContain("your-tool-id");
    expect(logged).not.toContain("secret prompt");
  });

  it("never sends OpenAI's error text to the client", async () => {
    openai.create = async () => {
      throw Object.assign(new Error("Incorrect API key provided: sk-proj-***tnQA"), {
        status: 401,
      });
    };
    const res = await handler(post({ task, messages: oneMessage }), ctx);
    const text = await res.text();
    expect(res.status).toBe(502);
    expect(text).not.toContain("Incorrect API key");
    expect(text).not.toContain("sk-proj");
  });

  it("passes a provider rate limit through as 429", async () => {
    openai.create = async () => {
      throw Object.assign(new Error("Rate limit"), { status: 429 });
    };
    const res = await handler(post({ task, messages: oneMessage }), ctx);
    expect(res.status).toBe(429);
  });

  it("returns 500 with the setup message when OPENAI_API_KEY is missing", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    const res = await handler(post({ task, messages: oneMessage }), ctx);
    expect(res.status).toBe(500);
    // video-curator shows a setup hint when it sees this text.
    expect(await errorOf(res)).toMatch(/missing openai_api_key/i);
  });
});

describe("runChat", () => {
  beforeEach(() => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("returns the same result as the HTTP handler", async () => {
    const result = await runChat({ task, messages: [{ role: "user", content: "hi" }] }, ctx);
    expect(result).toEqual({
      content: "ok",
      usage: { inputTokens: 3, outputTokens: 5 },
      task,
      model: "gpt-6-luna",
    });
  });

  it("throws AIRequestError with the status for rejected requests", async () => {
    const failure = await runChat(
      { task: "virtual-support.answer", messages: [{ role: "user", content: "hi" }] },
      { toolId: "tau-support" }
    ).catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(AIRequestError);
    expect((failure as AIRequestError).status).toBe(403);
  });
});
