# AI-Tools — Development

Technical reference for the monorepo: structure, AI API flow, stack, local setup, and how to add a tool.

For a product-facing overview of the hub and tools, see [`README.md`](./README.md).
Agent build instructions live under [`agents/workspace/`](./agents/workspace/README.md).

## Project structure

```
AI-Tools/
├── apps/                 ← Applications
│   ├── hub/              ← Homepage launcher — links to every tool
│   ├── tool-starter/     ← Template + agent guide (SKILL.md) for a new in-hub tool
│   ├── video-curator/    ← Tool for curating video transcripts and exporting clips
│   ├── course-builder/   ← Course structure and page authoring
│   ├── mbz-explorer/     ← Explore and work with MBZ packages (hub-hosted)
│   ├── tau-support/      ← Forum inbox and grounded draft answers for support staff
│   ├── dictionary-tool/  ← Excel glossary → Moodle XML (hub-hosted)
│   ├── drupal-tool/      ← Drupal helper: component bank, image generator, page QA (hub-hosted)
│   └── virtual-support/  ← Staff knowledge base with cited Q&A
│
├── packages/             ← Shared code
│   ├── config/           ← Shared Tailwind, TypeScript, and ESLint configs
│   ├── ui/               ← Shared React component library
│   ├── auth/             ← Platform auth (session, handoff, entitlements)
│   ├── ai-client/        ← Shared AI client (useAI hook) + server handler (OpenAI SDK)
│   ├── mbz-parser/       ← Reads and writes Moodle .mbz backups
│   └── dev-api/          ← Dev-only: serves api/*.ts handlers under vite dev
│
├── agents/               ← Build instructions for the Cursor agent
│   └── workspace/        ← Split monorepo docs (start at workspace/README.md)
├── turbo.json
└── pnpm-workspace.yaml
```

| Part | Role |
|---|---|
| `apps/hub` | Main launcher; tool list comes from `tools.config.ts` |
| `apps/tool-*` / other tools | One independent app per tool |
| `packages/*` | Shared design, UI, and AI client used by every app |

## AI API call flow

The OpenAI API key **never** reaches the browser. All AI calls go through a shared serverless handler.

```mermaid
flowchart LR
  C1["Tool code<br/>aiChat({ task, messages })"]
  Route["apps/*/api/chat.ts<br/>createChatRoute({ toolId })"]
  Handler["ai-client handler<br/>task registry · limits"]
  Provider["providers/openai.ts<br/>OPENAI_API_KEY"]
  API["OpenAI API"]

  C1 -->|"POST /api/chat"| Route
  Route -->|"Platform Auth"| Handler
  Handler --> Provider
  Provider --> API
  Handler -->|"{ content, usage }"| C1
```

**Key points:**
- **Callers name a task; they never pick settings.** Tools call `aiChat({ task, messages, systemPrompt })` (or `useAI()`) from `@workspace/ai-client/client`. The task registry in `packages/ai-client/src/server/tasks.ts` decides each task's model, temperature and JSON schema, and which tool may run it.
- **One file holds the key.** `packages/ai-client/src/server/providers/openai.ts` is the **only** file that imports the OpenAI SDK or reads `OPENAI_API_KEY`. It runs in Vercel serverless functions (Node.js runtime).
- **Routes are one line.** Each AI tool's `api/chat.ts` is `createChatRoute({ toolId, withAuth: withPlatformAuth })`: Platform login, approved status and tool access, then the shared handler. Server code that already passed auth calls `runChat(request, { toolId })`.
- **AI tools today:** tau-support, video-curator, virtual-support, drupal-tool (Page QA, through the hub route `api/drupal-qa.ts`). Embeddings are shared from `@workspace/ai-client/server`.
- **Local dev:** `vite dev` runs each app's real `api/*.ts` handlers through `packages/dev-api`.

See [`agents/workspace/ai-api-flow.md`](agents/workspace/ai-api-flow.md) for the architecture, tests and how to add a task, and [`agents/workspace/06-packages-ai-client.md`](agents/workspace/06-packages-ai-client.md) for the package layout. [`agents/workspace/secure-ai-client.md`](agents/workspace/secure-ai-client.md) is an archived historical migration guide.

## Tech stack

React + Vite + TypeScript · Tailwind CSS · Turborepo · pnpm · Vercel

## Quick start

```bash
pnpm install
pnpm dev
```

## Add a new tool

New tools live **inside the hub** by default (same site and login, no new Vercel project), like `dictionary-tool` and `drupal-tool`.

- **With a coding agent:** ask it to "look at the tool starter and build a new tool in this hub that …". It follows [`apps/tool-starter/SKILL.md`](apps/tool-starter/SKILL.md).
- **By hand:** follow the same file — it lists every step: copy `apps/tool-starter/`, build the UI, plug it into the hub, permissions (tool id + Supabase migration), optional AI through a hub route, docs and checks.
- Local ports taken: hub `5173`, video-curator `5174`, tool-starter `5175`, course-builder `5176`, mbz-explorer `5177`, tau-support `5178`, dictionary-tool `5179`, virtual-support `5180`, drupal-tool `5181`.

A **standalone** tool with its own Vercel project is only for tools that need their own server setup. See "How to Add a Tool" in [`agents/workspace/10-run-deploy-conventions.md`](agents/workspace/10-run-deploy-conventions.md).
