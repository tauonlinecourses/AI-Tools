<!-- AGENT DOC: Step 4 — Build packages/ai-client -->
<!-- Topic: Secure OpenAI wrapper — server.ts handler, client.ts useAI/aiChat -->
<!-- Part of: agents/workspace/ — start at README.md -->

> **Agents:** Read [README.md](./README.md) first for the full map. This file is **part 6 of 10**.
>
> ← Previous: [05-packages-ui-layout.md](./05-packages-ui-layout.md)
> → Next: [07-apps-hub-config.md](./07-apps-hub-config.md)

---

## Step 4 — Build `packages/ai-client`

**Security model:** the OpenAI API key is **never** in the browser bundle. Browser code imports
`@workspace/ai-client/client`, which POSTs `{ task, messages, systemPrompt }` to the relative
`/api/chat`. Only `src/server/providers/openai.ts` imports the OpenAI SDK or reads
`OPENAI_API_KEY`. The architecture, tests and "add a task" steps are in
[ai-api-flow.md](./ai-api-flow.md).

### Layout

```
packages/ai-client/
  src/client.ts                 useAI() / aiChat() / aiChatResult() — browser-safe
  src/index.ts                  re-exports client.ts
  src/server.ts                 entry for `./server` (re-exports server/*)
  src/server/tasks.ts           TASKS registry (model, temperature, output, owning toolIds)
  src/server/handler.ts         provider-neutral validation, limits, metrics
  src/server/runChat.ts         in-process call for server code
  src/server/embed.ts           shared embeddings + /api/embed body parser
  src/server/providers/openai.ts   the only OpenAI SDK user
  src/vercel.ts                 createChatRoute({ toolId, withAuth }) / createChatBridge(toolId)
  vercel.cjs                    `./vercel` entry: `exports.createChatRoute = …`
  scripts/check-vercel-export.mjs  postbuild: ESM import of vercel.cjs must expose the functions
  scripts/tools.smoke.ts        live smoke (pnpm smoke, costs a few cents)
```

### `package.json`

- **Exports:**
  - `.` and `./client` are source-only (Vite compiles them).
  - `./server` has `node` → `dist/server.js`, `default` → `src/server.ts`.
  - `./vercel` has `default` → `vercel.cjs`.
- **Build:** `tsc -p tsconfig.build.json && node scripts/check-vercel-export.mjs`.
- **Why `vercel.cjs` uses `exports.name = …`:** Node ESM (`"type": "module"` apps) only sees
  named exports of a CJS file through its export lexer. A bare `exports.default = fn` arrives as
  `{ default: fn }` and crashed with `FUNCTION_INVOCATION_FAILED`. The postbuild check catches a
  regression.
- **Under `vite dev`:** `packages/dev-api` aliases `./vercel` and `./server` to source, so dev
  never needs `dist`.
- **Under vitest:** tests run before `pnpm build` in CI, so app `vitest.config.ts` files alias
  `@workspace/ai-client/server` to source.

> Workspace consumers use the **`workspace:*`** protocol (never `file:`). `file:` makes pnpm
> copy a source-only snapshot into its store at install time, so a later-built `dist` is
> invisible to the app and the serverless function crashes.

### Request contract

```ts
// browser
aiChat({ task: "video-curator.segment-transcript", messages, systemPrompt }): Promise<string>
aiChatResult(sameOptions): Promise<{ content, usage }>
useAI(): { ask, loading, error, usage }

// server (auth already done)
runChat({ task, messages, systemPrompt }, { toolId }): Promise<{ content, usage, task, model }>
```

Callers never send `model`, `temperature` or `responseFormat`; the handler returns 400 if they do.

### Guardrails (`handler.ts`)

| Rule | Value |
|---|---|
| Task | must exist in `TASKS` (400) and list the route's `toolId` (403) |
| `max_tokens` | Always `4096` |
| Max messages | 40 |
| Max chars / message (and systemPrompt) | 16 000 |
| Max total chars | 64 000 → `413` |
| Errors | `{ error }` JSON; provider text is never returned; 429 passes through, else 502 |
| Stdout metric | `{ event: "ai_chat", status, task, toolId, model, messageCount, latencyMs }` — never prompts |

Auth is **not** in this package: `createChatRoute` takes `withAuth` (pass
`withPlatformAuth` from `@workspace/auth/server`).

### Consuming apps

An app with AI declares `"@workspace/ai-client": "workspace:*"`, adds its tasks to `TASKS`,
and has a one-line `api/chat.ts`:

```ts
import { createChatRoute } from "@workspace/ai-client/vercel";
import { withPlatformAuth } from "@workspace/auth/server";

export default createChatRoute({ toolId: "video-curator", withAuth: withPlatformAuth });
```

Its `vercel.json` build command builds `@workspace/auth` and `@workspace/ai-client` before the app.
