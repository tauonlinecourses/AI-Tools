<!-- AGENT DOC: Step 6 — apps/tool-starter template -->
<!-- Topic: in-hub tool template + agent guide (apps/tool-starter/SKILL.md) -->
<!-- Part of: agents/workspace/ — start at README.md -->

> **Agents:** Read [README.md](./README.md) first for the full map. This file is **part 9 of 10**.
>
> ← Previous: [08-apps-hub-ui.md](./08-apps-hub-ui.md)
> → Next: [10-run-deploy-conventions.md](./10-run-deploy-conventions.md)

---

## Step 6 — `apps/tool-starter` (Template for New In-Hub Tools)

`tool-starter` is a **template only** — it is not listed in `apps/hub/src/tools.config.ts`. It is the starting point for a tool hosted **inside the hub** (same site and login, no new Vercel project), like `dictionary-tool` and `drupal-tool`.

The step-by-step guide lives next to the code: **[`apps/tool-starter/SKILL.md`](../../apps/tool-starter/SKILL.md)**. Agents follow it when someone asks for a new tool. `.claude/skills/new-hub-tool/SKILL.md` points Claude Code at the same file. Keep the guide up to date when hub wiring changes (new files a tool must touch, new checks).

### What the template contains

```
apps/tool-starter/
├── SKILL.md          ← the guide for coding agents (deleted from each copy)
├── README.md         ← short intro for people (deleted from each copy)
├── agents/           ← README.md + tool-spec.md template; every tool keeps this folder
├── index.html        ← standalone dev page (lang="he" dir="rtl")
├── vite.config.ts    ← standalone dev server, port 5175
└── src/
    ├── paths.ts      ← STARTER_TOOL_ID / STARTER_BASE ("/tool-starter"); renamed per tool
    ├── App.tsx       ← PageLayout + <Routes>, no Router of its own (the hub provides it)
    ├── main.tsx      ← standalone dev entry only: ToolAuthGate + BrowserRouter
    └── pages/HomePage.tsx ← placeholder UI, replaced by the tool
```

No `api/` folder and no `vercel.json`: an in-hub tool ships inside the hub's build. Server or AI work goes into a hub route (`apps/hub/api/<tool-id>.ts`), following `apps/hub/api/drupal-qa.ts` — see SKILL.md Step 5.

### How a copied tool joins the hub (summary)

- Hub compiles the tool's `src/`: alias in `apps/hub/vite.config.ts`, `include` in `apps/hub/tsconfig.json`, `content` in `apps/hub/tailwind.config.ts`, path in `apps/hub/vercel.json` `ignoreCommand`.
- Route `/<tool-id>/*` in `apps/hub/src/App.tsx` renders `<Name>Host` (copy of `DictionaryToolHost.tsx`), which checks the Platform session and `allowedToolIds`.
- Catalog entry with `hubPath` in `tools.config.ts`, Hebrew copy in `i18n.ts`, hover card in `toolDetails.ts`, admin labels and handover docs.
- Tool id in `PLATFORM_TOOL_IDS` (`packages/auth/src/constants.ts`) and in a new `group_tools_tool_id_check` migration that a person applies in Supabase.

### AI template task

`packages/ai-client/src/server/tasks.ts` keeps `tool-starter.example` (owner `your-tool-id`) as the example task. The ai-client tests use it as a generic fixture; new tools add their own `<tool-id>.<action>` tasks instead of renaming it.
