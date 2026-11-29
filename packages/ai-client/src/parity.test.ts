import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handler } from "./server";
import { PARITY_CASES } from "./parity.fixtures";

const calls = vi.hoisted(() => [] as unknown[]);

vi.mock("openai", () => ({
  default: class {
    chat = {
      completions: {
        create: async (params: unknown) => {
          calls.push(params);
          return {
            choices: [{ message: { content: "ok" } }],
            usage: { prompt_tokens: 1, completion_tokens: 1 },
          };
        },
      },
    };
  },
}));

function post(body: unknown): Request {
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * Snapshots the exact OpenAI request each task sends. The snapshot was
 * recorded before the task registry existed; it must not change unless a
 * change to what OpenAI receives is intended.
 */
describe("OpenAI request parity per task", () => {
  beforeEach(() => {
    calls.length = 0;
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  for (const c of PARITY_CASES) {
    it(c.task, async () => {
      // Before the task registry: `{ ...c.legacy, messages, systemPrompt }`.
      const res = await handler(
        post({
          task: c.task,
          messages: c.messages,
          ...(c.systemPrompt ? { systemPrompt: c.systemPrompt } : {}),
        }),
        { toolId: c.toolId }
      );
      expect(res.status).toBe(200);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchSnapshot();
    });
  }
});
