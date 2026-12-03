import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMBED_MAX_BATCH, embedTexts, parseEmbedRequestBody } from "./server";

const openai = vi.hoisted(() => ({
  calls: [] as unknown[],
  create: async (_params: unknown): Promise<unknown> => ({
    // Out of order on purpose: results must follow input order.
    data: [
      { index: 1, embedding: [0.2] },
      { index: 0, embedding: [0.1] },
    ],
    usage: { prompt_tokens: 7 },
  }),
}));

vi.mock("openai", () => ({
  default: class {
    embeddings = {
      create: (p: unknown) => {
        openai.calls.push(p);
        return openai.create(p);
      },
    };
  },
}));

const okCreate = openai.create;

beforeEach(() => {
  openai.calls.length = 0;
  vi.stubEnv("OPENAI_API_KEY", "test-key");
});
afterEach(() => {
  openai.create = okCreate;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("embedTexts", () => {
  it("embeds trimmed texts with the indexing model, in input order", async () => {
    const result = await embedTexts([" a ", "b"]);
    expect(openai.calls[0]).toEqual({
      model: "text-embedding-3-small",
      input: ["a", "b"],
      dimensions: 1536,
    });
    expect(result).toEqual({
      embeddings: [[0.1], [0.2]],
      model: "text-embedding-3-small",
      dimensions: 1536,
      tokens: 7,
    });
  });

  it("rejects empty, oversized and blank batches with 400", async () => {
    const big = Array.from({ length: EMBED_MAX_BATCH + 1 }, () => "x");
    for (const texts of [[], big, ["ok", "  "]]) {
      await expect(embedTexts(texts)).rejects.toMatchObject({ statusCode: 400 });
    }
  });

  it("returns 500 when OPENAI_API_KEY is missing", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    await expect(embedTexts(["a"])).rejects.toMatchObject({
      statusCode: 500,
      message: "Missing OPENAI_API_KEY on server.",
    });
  });

  it("fails when fewer embeddings come back than requested", async () => {
    openai.create = async () => ({ data: [{ index: 0, embedding: [0.1] }] });
    await expect(embedTexts(["a", "b"])).rejects.toMatchObject({ statusCode: 500 });
  });

  it("hides OpenAI's error text and logs only status and code", async () => {
    openai.create = async () => {
      throw Object.assign(new Error("Incorrect API key provided: sk-proj-***tnQA"), {
        status: 401,
        code: "invalid_api_key",
      });
    };
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const failure = await embedTexts(["שאלה"]).catch((err: Error) => err);

    expect(failure).toMatchObject({
      statusCode: 502,
      message: "AI service is temporarily unavailable",
    });
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).toContain("invalid_api_key");
    expect(logged).not.toContain("sk-proj");
  });
});

describe("parseEmbedRequestBody", () => {
  it("accepts a non-empty array of non-blank strings", () => {
    expect(parseEmbedRequestBody({ texts: ["a"] })).toEqual({ texts: ["a"] });
  });

  it("rejects bad bodies with a message", () => {
    for (const body of [null, "x", {}, { texts: "a" }, { texts: [] }, { texts: [""] }]) {
      expect(parseEmbedRequestBody(body)).toHaveProperty("error");
    }
  });
});
