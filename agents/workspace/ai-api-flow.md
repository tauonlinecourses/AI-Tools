# AI API Flow — Architecture & Roadmap

How AI calls travel from a tool to OpenAI and back, why the OpenAI API key never
reaches the browser, and how to add or change an AI feature.

> Related docs: [secure-ai-client.md](./secure-ai-client.md) (historical migration guide) and
> [06-packages-ai-client.md](./06-packages-ai-client.md) (`@workspace/ai-client` package internals).

---

## 1. Goal

- The OpenAI API key never appears in the browser bundle.
- Every AI call is a **named task**. The server decides each task's model, temperature and
  output format, so callers can't pick an expensive model or another tool's prompt.
- All provider code lives in one module, so a provider switch touches one file.

---

## 2. Request flow

```mermaid
flowchart LR
  subgraph Browser
    C1[Tool component / lib]
    Client["@workspace/ai-client/client<br/>useAI() / aiChat({ task, ... })"]
  end

  subgraph Vercel["Vercel Serverless Function (Node.js runtime)"]
    Route["apps/*/api/chat.ts<br/>createChatRoute({ toolId, withAuth })"]
    Handler["server/handler.ts<br/>validate · task lookup · tool check · limits · metrics"]
    Tasks["server/tasks.ts<br/>TASKS registry"]
    Provider["server/providers/openai.ts<br/>the only file with the SDK + key"]
    ServerCode["server code (tau-data, /api/ask)<br/>runChat(req, { toolId })"]
  end

  API["OpenAI API"]

  C1 -->|"ask / aiChat"| Client
  Client -->|"POST /api/chat { task, messages, systemPrompt }"| Route
  Route -->|"withPlatformAuth(toolId)"| Handler
  ServerCode --> Handler
  Handler --> Tasks
  Handler --> Provider
  Provider -->|"OPENAI_API_KEY (server env only)"| API
  Handler -->|"{ content, usage, task, model }"| Client
```

**Step by step:**

1. A tool calls `ask({ task, messages, systemPrompt? })` from `useAI()`, or `aiChat()` /
   `aiChatResult()`, imported from `@workspace/ai-client/client`.
2. The client POSTs to the relative `/api/chat` with the Platform JWT. There is no key in the browser.
3. `apps/<app>/api/chat.ts` is `createChatRoute({ toolId, withAuth: withPlatformAuth })`. Auth
   checks the user is approved and entitled to `toolId`.
4. `handler.ts` looks the task up in `TASKS`. It rejects:
   - unknown tasks (400)
   - tasks registered for another tool (403)
   - requests that still send `model`, `temperature` or `responseFormat` (400)

   It then applies the size limits.
5. `providers/openai.ts` sends the task's model, temperature and (for JSON tasks) a strict
   `json_schema` response format.
6. The response is `{ content, usage, task, model }`. `aiChat()` resolves to `content`;
   `aiChatResult()` and `useAI().usage` also expose token usage.

Server code that already passed an auth gate (tau-support's `/api/tau-data`, virtual-support's
`/api/ask`) calls `runChat(request, { toolId })` directly. It runs the same validation and limits,
with no fake HTTP request.

---

## 3. Key files

| File | Role | Runs where |
| --- | --- | --- |
| `packages/ai-client/src/client.ts` | `useAI()`, `aiChat()`, `aiChatResult()`. No SDK, no key. | Browser |
| `packages/ai-client/src/server/tasks.ts` | `TASKS`: task id → owning tool ids, model, temperature, output (text / JSON schema). Browser-safe, so callers can import `TaskId`. | Both |
| `packages/ai-client/src/server/handler.ts` | `handler(request, { toolId })` / `executeChat`: validation, task + tool check, limits, metrics. Provider-neutral. | Server |
| `packages/ai-client/src/server/runChat.ts` | In-process call for server code; throws `AIRequestError` with the status. | Server |
| `packages/ai-client/src/server/embed.ts` | Shared embeddings (`text-embedding-3-small`, 1536 dims) + `/api/embed` body parser. | Server |
| `packages/ai-client/src/server/providers/openai.ts` | The **only** file importing `openai` or reading `OPENAI_API_KEY` (chat + embeddings). | Server |
| `packages/ai-client/src/vercel.ts` + `vercel.cjs` | `createChatRoute` / `createChatBridge`: Vercel `(req, res)` ↔ Web `Request`/`Response`. `scripts/check-vercel-export.mjs` checks the ESM import after every build. | Server |
| `apps/*/api/chat.ts` | One line: `createChatRoute({ toolId: "…", withAuth: withPlatformAuth })`. | Server |

Tools with AI today: **tau-support**, **video-curator**, **virtual-support** (each with `/api/chat`),
and **drupal-tool**, which runs inside the hub and calls `runChat` from the hub route `api/drupal-qa.ts`.
course-builder, mbz-explorer and the hub have no `/api/chat`.

---

## 4. Adding or changing an AI feature

1. Add a task to `TASKS` in `packages/ai-client/src/server/tasks.ts`:
   - Name it `<tool-id>.<what-it-does>`.
   - Set `toolIds: ["<tool-id>"]`, plus the model, temperature and `output`.
   - For JSON output, give a strict schema: build objects with `strictObject` (every property
     required, `additionalProperties: false`).
2. Call it with `aiChat({ task: "<tool-id>.<what>", messages, systemPrompt })` (browser) or
   `runChat(…, { toolId })` (server). Prompts stay in the tool.
3. Add a parity case to `src/parity.fixtures.ts`, run `pnpm --filter @workspace/ai-client test -u`
   once, and check that the new snapshot is the request you intend.
4. If the tool has no route yet: a tool hosted inside the hub adds a hub route
   (`apps/hub/api/<tool-id>.ts`, see `apps/tool-starter/SKILL.md` Step 5). A standalone tool adds
   `api/chat.ts` (copy one from video-curator) and is added to the expected list in `src/vercel.test.ts`.

To change a model or temperature, edit the task. The parity snapshot shows the exact change.

---

## 5. Tests

| Test | What it proves |
| --- | --- |
| `packages/ai-client/src/parity.test.ts` | Snapshot of the exact OpenAI request per task (recorded before the restructure). Any unintended change fails. |
| `packages/ai-client/src/server.test.ts`, `tasks.test.ts`, `embed.test.ts`, `vercel.test.ts` | Validation, limits, task/tool checks, error hiding, usage, embeddings, route wiring for every app. |
| `apps/*/…/*.test.ts` (segmentTranscript, aiTasks, questionDashboard, askHandler) | Each tool sends its task and turns canned model output into the right result. |
| `pnpm --filter @workspace/ai-client smoke` | **Live, costs a few cents, never in CI.** Runs every tool's real prompts through OpenAI (retrieval stubbed). Results go to `packages/ai-client/smoke-results/` (git-ignored); set `SMOKE_LABEL` to name a run. |

---

## 6. Why it is secure today

- **The key never reaches the browser.** It is read only in `providers/openai.ts`, from server
  env, never `VITE_*`.
- **Callers can't pick models.** The task decides; a caller sending `model` gets a 400.
- **Tools can only run their own tasks.** The route's `toolId` must be in the task's `toolIds`.
- **Auth on every `/api/chat`.** `withPlatformAuth` checks the Platform JWT, approved status and
  tool entitlement. See [security.md](./security.md).
- **Guardrails:**
  - `max_tokens` is always 4096.
  - At most 40 messages, 16k chars each and 64k in total (`413` when oversized).
  - Provider error text is never returned (it can quote the key).
  - Stdout metrics record `task`, `toolId`, `model`, `status` and `latencyMs`, never prompt text.

---

## 7. Roadmap — before public / untrusted production

- **Rate limiting:** per-user / per-IP token bucket (e.g. Upstash Redis).
- **Per-user budgets:** `usage` is now returned on every call, so you can sum tokens per user/day.
- **Observability:** ship the `ai_chat` metric lines to a dashboard.
- **Streaming:** for faster perceived latency on long answers.
- **Retries & timeouts:** bounded retry on transient 429/5xx.

After deploy, run [prod-smoke-checklist.md](./prod-smoke-checklist.md).
