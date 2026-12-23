---
name: new-hub-tool
description: Build a new tool that lives inside the AI Tools hub (same site, no new Vercel project), like the Dictionary tool or Drupal Helper. Use when someone asks to create, add or scaffold a new tool in this repo from a description.
---

# Build a new in-hub tool

This guide is for coding agents (Claude, Cursor, …). Someone gave you a short description of a tool
they want. Follow the steps below in order. When you finish, the tool opens at `https://<hub>/<tool-id>`,
appears as a card on the hub, and is protected by the hub's login and group permissions. **No new Vercel
project, no new server.**

Working examples to copy from when in doubt:
- `apps/dictionary-tool` — browser-only tool (Excel → XML). Simplest reference.
- `apps/drupal-tool` — larger tool, uses AI through a hub route (`apps/hub/api/drupal-qa.ts`).
- Commit `856ac53` ("Add Drupal Helper…") shows every file touched when a tool was added: `git show --stat 856ac53`.

Read the repo's root `README.md` and `DEVELOPMENT.md` first if you have not. Monorepo-wide docs are in
`agents/workspace/` (start at its `README.md`).

---

## Step 0 — Agree on the details before writing code

Ask the person for anything below that their description does not answer. Suggest sensible values
and let them confirm; do not invent them silently.

| Detail | Example | Notes |
|---|---|---|
| Tool id | `glossary-checker` | kebab-case, unique; used in the URL, permissions and folder name |
| English name + one-line description | "Glossary Checker" | shown on the hub card |
| Hebrew name + one-line description | "בודק מילון" | the hub's default language is Hebrew |
| Category | `Education`, `Video`, `Tech` | existing categories in `apps/hub/src/tools.config.ts` |
| Icon | `book` | one of: `bolt film book search zip page-question library` (`apps/hub/src/components/ToolIcon.tsx`) |
| Status | `beta` | `live`, `beta` or `coming-soon` |
| Who gets access | `all-staff`, `admin-all-tools` | group slugs seeded by the migration; admins can change them later in Hub Admin |
| Needs AI or server work? | yes / no | yes → also do Step 5 |

Then write the plan back to the person in a few lines and get their OK.

If the tool would need its **own** database, file storage, or long-running server, stop and tell the person:
that is a bigger change than this guide covers.

Below, `<tool-id>` is the id (e.g. `glossary-checker`), `<Name>` is PascalCase (e.g. `GlossaryChecker`),
and `<PREFIX>` is UPPER_SNAKE (e.g. `GLOSSARY_CHECKER`).

---

## Step 1 — Copy the template

1. Copy `apps/tool-starter/` to `apps/<tool-id>/`. Then in the copy:
   - **Delete** `SKILL.md` and `README.md` (they describe the template, not the tool).
   - `package.json` → `"name": "<tool-id>"`.
   - `vite.config.ts` → pick the next free port. Taken: hub 5173, video-curator 5174, tool-starter 5175,
     course-builder 5176, mbz-explorer 5177, tau-support 5178, dictionary-tool 5179, virtual-support 5180,
     drupal-tool 5181. Check with `grep -h "port:" apps/*/vite.config.ts`.
   - `index.html` → `<title>` = Hebrew name.
   - `src/paths.ts` → rename `STARTER_TOOL_ID`, `STARTER_BASE`, `starterHomePath` to
     `<PREFIX>_TOOL_ID`, `<PREFIX>_BASE`, `<camelCase>HomePath`; set values to `"<tool-id>"` and `"/<tool-id>"`.
     Update the imports in `src/App.tsx` and `src/main.tsx`.
   - `src/App.tsx` → set the four `PageLayout` texts (English/Hebrew name and description).
   - `agents/README.md` → replace the template note with what the tool does. Fill in `agents/tool-spec.md`.
2. Run `pnpm install` at the repo root so the new workspace package is linked.

## Step 2 — Build the tool's UI

- Put pages in `src/pages/`, components in `src/components/`, pure logic in `src/lib/`.
- Use the shared components from `@workspace/ui` (`Button`, `Card`, `Input`, `Badge`, `Spinner`) and the
  Tailwind tokens from `packages/config/tailwind.base.ts`. Keep `PageLayout` in `App.tsx`: it draws the hub header.
- Hebrew UI text, right-to-left (`dir="rtl"` on the page wrapper), like the Dictionary tool.
- `App.tsx` must **not** create its own `<BrowserRouter>`; the hub provides it. Use `<Routes>` only.
- npm packages the tool needs go in **the tool's own** `package.json` (the hub compiles the tool's source
  files and resolves imports from the tool's folder). Run `pnpm install` after adding them.
- Pure logic with clear inputs/outputs gets tests: add `"test": "vitest run"` to `package.json`, a
  `vitest.config.ts` (copy `apps/drupal-tool/vitest.config.ts` and its `happy-dom` dev
  dependency; `vitest` itself comes from the repo root) and `src/**/*.test.ts` files.
- No secrets in browser code. Anything that needs a key goes through a hub route (Step 5).

## Step 3 — Plug the tool into the hub

All paths are in `apps/hub/` unless noted. Copy the existing `dictionary-tool` lines in each file and adapt.

| File | Change |
|---|---|
| `vite.config.ts` | add `const <camel>Src = path.resolve(hubDir, "../<tool-id>/src");` and alias `"<tool-id>": <camel>Src` |
| `tsconfig.json` | add `"../<tool-id>/src"` to `include` |
| `tailwind.config.ts` | add `"../<tool-id>/src/**/*.{ts,tsx}"` to `content` (otherwise the tool's styles are missing in the hub) |
| `vercel.json` | add `../<tool-id>` to the `ignoreCommand` paths (so hub deploys when the tool changes). Vercel caps this string at 256 characters |
| `src/components/<Name>Host.tsx` | new file: copy `DictionaryToolHost.tsx`; change the import to `../../../<tool-id>/src/App`, the tool id in `allowedToolIds.includes("<tool-id>")`, and the names |
| `src/App.tsx` | import `<PREFIX>_BASE` from `../../<tool-id>/src/paths` and the host; add a `<Route path={\`${<PREFIX>_BASE}/*\`}>` wrapped in `<ApprovedOnly>` like the others |
| `src/tools.config.ts` | add an entry with `id`, English `name`/`description`, `hubPath: "/<tool-id>"`, `icon`, `status`, `category`. **No** `url` or `devUrl` |
| `src/i18n.ts` | add the Hebrew `name`/`description` to `toolCopy` |
| `src/toolDetails.ts` | add `addedAt`/`updatedAt` (today, `YYYY-MM-DD`) and English + Hebrew `about` and `features` for the hover card. Optional `image`: a wide screenshot in `public/tools images/` |
| `src/components/admin/tools.ts` | add the Hebrew/English label to `TOOL_LABELS` |
| `src/components/admin/toolDocs.ts` | add a Hebrew handover entry (copy the `dictionary-tool` one; `hosting` = hosted inside the hub) |

## Step 4 — Permissions (who can open the tool)

The hub only shows and opens a tool for users whose group has that tool id. Two places must know the id:

1. `packages/auth/src/constants.ts` → add `"<tool-id>"` to `PLATFORM_TOOL_IDS`.
2. A new migration `apps/course-builder/supabase/migrations/<NNN>_add_<tool_id>.sql`, where `<NNN>` is the
   next number after the highest existing one (`ls apps/course-builder/supabase/migrations`). Copy
   `025_add_drupal_tool.sql`: re-create the `group_tools_tool_id_check` constraint with **every id currently in
   the newest such migration plus the new one**, then seed the agreed groups.

**Do not run the migration yourself.** It changes the shared production database. Tell the person to run it
in the Supabase SQL editor (platform project) before the tool goes live. Until they do, the tool card shows
"no permission" for everyone.

## Step 5 — Only if the tool needs AI or other server work

In-hub tools cannot have their own `api/` folder. Server code goes into the **hub's** API instead, which
already runs on the hub's Vercel project and already has `OPENAI_API_KEY`. Follow the Drupal Helper pattern:

1. **AI task** — in `packages/ai-client/src/server/tasks.ts` add one entry per AI action, named
   `<tool-id>.<action>`, with `toolIds: ["<tool-id>"]`, the model, and `output` (`text`, or `json` with a
   strict schema). Look at the `drupal-tool.*` entries. The tests in `packages/ai-client` check these rules.
2. **Server logic** — `apps/hub/server/<camel>/handler.ts`: validate and size-limit every input, call
   `runChat({ task, systemPrompt, messages }, { toolId: "<tool-id>" })` from `@workspace/ai-client/server`.
   Keep prompts on the server. See `apps/hub/server/drupalQa/handler.ts`; add a `handler.test.ts` that passes
   a fake `chat` function (no real AI calls in tests).
3. **Route** — `apps/hub/api/<tool-id>.ts`: POST only, parse the body, call the handler, and export
   `withPlatformAuth(handler, { toolId: "<tool-id>" })` from `@workspace/auth/server`. Copy `apps/hub/api/drupal-qa.ts`.
   If calls can take longer than the default, add `"api/<tool-id>.ts": { "maxDuration": 60 }` under
   `functions` in `apps/hub/vercel.json`.
4. **Browser side** — `apps/<tool-id>/src/lib/api.ts`: call the route with `authFetch("/api/<tool-id>", …)` from
   `@workspace/auth/client` (it sends the user's session). Copy `apps/drupal-tool/src/qa/api.ts`. Show Hebrew
   error messages.
5. The route only exists in the hub. To test AI features locally, run the hub (`pnpm --filter hub dev`), not
   the tool's own dev server.
6. **Ask the person before running anything that calls the real AI API** (it costs money). Unit tests with a
   fake `chat` are fine to run.

Background: `agents/workspace/ai-api-flow.md` and `agents/workspace/secure-ai-client.md`.

## Step 6 — Update the docs

Keep docs in step with the code (the repo treats them as the source of truth):
- `README.md` — add the tool to the tools table.
- `DEVELOPMENT.md` — add the port to the port list.
- `agents/workspace/01-overview.md` — folder tree and port list.
- `agents/workspace/README.md` — port table.
- `agents/workspace/07-apps-hub-config.md` — hub-hosted tools list.
- `agents/workspace/security.md` — tool id list / check constraint line.
- `agents/workspace/prod-smoke-checklist.md` — one line to open the tool after deploy.

## Step 7 — Check your work

Run from the repo root and fix every failure before saying you are done:

```
pnpm install
pnpm --filter <tool-id> type-check
pnpm --filter <tool-id> lint
pnpm --filter hub type-check
pnpm --filter hub lint
pnpm --filter hub test
pnpm --filter @workspace/auth test
pnpm --filter @workspace/ai-client test     # only if you did Step 5
pnpm --filter hub build
```

Then run the hub (`pnpm --filter hub dev`, http://localhost:5173) and open `/<tool-id>`. Logging in needs the
`.env` values described in `DEVELOPMENT.md`; if the person has none, say so instead of guessing.

## Step 8 — Hand over

Tell the person, in plain words:
- what you built and which files you added or changed;
- which checks passed, and anything you could not check (e.g. login, real AI calls);
- **what they still have to do:** run the new migration in Supabase; commit and open a pull request (do not
  commit unless they ask); after merge, Vercel redeploys the hub on its own — no new Vercel project needed.
