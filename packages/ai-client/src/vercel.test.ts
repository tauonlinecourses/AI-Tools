import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { createChatRoute, type WithAuth } from "./vercel";
import { TASKS } from "./server/tasks";

vi.mock("openai", () => ({
  default: class {
    chat = {
      completions: {
        create: async () => ({
          choices: [{ message: { content: "ok" } }],
          usage: { prompt_tokens: 1, completion_tokens: 1 },
        }),
      },
    };
  },
}));

function fakeReq(body: unknown): VercelRequest {
  return {
    method: "POST",
    url: "/api/chat",
    headers: { host: "localhost", "content-type": "application/json" },
    body,
  } as unknown as VercelRequest;
}

function fakeRes() {
  const res = {
    statusCode: 200,
    body: "",
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    setHeader: () => res,
    end(text: string) {
      res.body = text;
      return res;
    },
    json(value: unknown) {
      res.body = JSON.stringify(value);
      return res;
    },
  };
  return res;
}

/** Stand-in for withPlatformAuth: lets the request through or answers 401. */
function fakeAuth(allow: boolean): { withAuth: WithAuth; seen: string[] } {
  const seen: string[] = [];
  const withAuth: WithAuth = (handler, { toolId }) => async (req, res) => {
    seen.push(toolId);
    if (!allow) return res.status(401).json({ error: "Unauthorized" });
    return handler(req, res);
  };
  return { withAuth, seen };
}

describe("createChatRoute", () => {
  beforeEach(() => {
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.spyOn(console, "log").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("checks auth for its toolId and stops unauthenticated requests", async () => {
    const auth = fakeAuth(false);
    const route = createChatRoute({ toolId: "video-curator", withAuth: auth.withAuth });
    const res = fakeRes();
    await route(fakeReq({}), res as unknown as VercelResponse);
    expect(auth.seen).toEqual(["video-curator"]);
    expect(res.statusCode).toBe(401);
  });

  it("runs the tool's own task once auth passes", async () => {
    const route = createChatRoute({ toolId: "video-curator", withAuth: fakeAuth(true).withAuth });
    const res = fakeRes();
    await route(
      fakeReq({
        task: "video-curator.segment-transcript",
        messages: [{ role: "user", content: "hi" }],
      }),
      res as unknown as VercelResponse
    );
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ content: "ok", model: "gpt-4o-mini" });
  });

  it("refuses another tool's task even for an authenticated user", async () => {
    const route = createChatRoute({ toolId: "video-curator", withAuth: fakeAuth(true).withAuth });
    const res = fakeRes();
    await route(
      fakeReq({ task: "virtual-support.answer", messages: [{ role: "user", content: "hi" }] }),
      res as unknown as VercelResponse
    );
    expect(res.statusCode).toBe(403);
  });
});

describe("app chat routes", () => {
  const appsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../apps");
  const routes = fs
    .readdirSync(appsDir)
    .map((app) => ({ app, file: path.join(appsDir, app, "api", "chat.ts") }))
    .filter(({ file }) => fs.existsSync(file));

  const taskOwners = new Set<string>(Object.values(TASKS).flatMap((t) => [...t.toolIds]));

  it("exist only for tools that have AI tasks", () => {
    expect(routes.map((r) => r.app).sort()).toEqual(
      ["tau-support", "tool-starter", "video-curator", "virtual-support"]
    );
  });

  for (const { app, file } of routes) {
    it(`${app}: uses createChatRoute with withPlatformAuth and a tool id that owns tasks`, () => {
      const source = fs.readFileSync(file, "utf8");
      expect(source).toContain("createChatRoute(");
      expect(source).toContain("withAuth: withPlatformAuth");
      const literal = /toolId:\s*"([^"]+)"/.exec(source)?.[1];
      const constant = /const TOOL_ID = "([^"]+)"/.exec(source)?.[1];
      const toolId = literal ?? constant;
      expect(toolId, "toolId").toBeDefined();
      expect(taskOwners.has(toolId!), `no task lists toolId "${toolId}"`).toBe(true);
    });
  }
});
