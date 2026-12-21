<!-- AGENT DOC: Run, deploy, add tools & design rules -->
<!-- Topic: pnpm scripts, Vercel, adding tools, design rules -->
<!-- Part of: agents/workspace/ — start at README.md -->

> **Agents:** Read [README.md](./README.md) first for the full map. This file is **part 10 of 10**.
>
> ← Previous: [09-apps-tool-starter.md](./09-apps-tool-starter.md)
> → Next: *(end)*

---

## Choose a Tool Boundary

The monorepo and deployment boundaries solve different problems: all tools can share one Git repository, while only tools that need operational independence require separate apps and Vercel projects.

### Put a small tool inside the Hub

Implement a small utility or single-page tool as a route in `apps/hub` (for example, `/calculator` or `/mbz-explorer`) when it:

- uses the Hub's dependencies, configuration, and release cycle;
- does not need isolated environment variables, serverless APIs, or scaling; and
- is simple enough that it does not justify a standalone application.

It is built and deployed with the existing Hub Vercel project. Register its route in the Hub router and list it in `tools.config.ts` with `hubPath` (e.g. `"/mbz-explorer"`) instead of a Vercel `url`. Opening a hub-hosted tool navigates in-app (same Platform session — no auth handoff). **MBZ Explorer**, **Dictionary Tool**, and **Drupal Helper** are the references for sibling apps imported into the hub (`apps/mbz-explorer` / `apps/dictionary-tool` / `apps/drupal-tool`). **Video Transcriber** is a guide-only page implemented directly in `apps/hub` (`/video-transcriber`) with a SharePoint download link — no separate app package.

### Create a standalone app

Create a separate app under `apps/` and a separate Vercel project when a tool has substantial dependencies, its own API functions or environment variables, independent release needs, or benefits from failure and scaling isolation. Follow the standalone-tool checklist below.

Vercel projects cannot be nested beneath the Hub project. Separate projects can still import the same Git repository: each Vercel project's **Root Directory** determines which app it builds. If a Hub-hosted tool later grows, extract it into a standalone app and replace its Hub route with a link to the new deployment.

---

## Step 7 — Run It

```bash
# Install all dependencies across all packages and apps
pnpm install

# Run everything in parallel (hub + all tools)
pnpm dev

# Run only the hub
pnpm --filter hub dev

# Run only one tool
pnpm --filter tool-starter dev

# Build everything
pnpm build
```

### Local `/api/*` under `vite dev` (`packages/dev-api`)

Every app's `vite.config.ts` adds `vercelApiPlugin` from `packages/dev-api`, so plain `pnpm dev` serves the app's **real** `api/*.ts` Vercel handlers. There are no hand-written dev copies of the handlers.

- **Routing:** `/api/<path>` runs `api/<path>.ts` (or `api/<path>/index.ts`) when that file exists. Segments starting with `_` and unknown paths fall through to Vite. A file under `api/` without a default export returns 404, so put shared helpers outside `api/` (e.g. `apps/hub/server/`, `apps/tau-support/server/`). On Vercel every `api/` file becomes its own function.
- **Loading:** handlers load through `server.ssrLoadModule`, which transpiles TypeScript, maps `.js` imports to `.ts`, and picks up edits without restarting. In dev only, the plugin aliases `@workspace/auth/server` and `@workspace/ai-client/vercel` to their `src/*.ts` files, because their production `exports` point at compiled CJS. The SSR module graph shares one copy of each, so `instanceof AuthError` works across files.
- **Vercel shim:** `req.body` is parsed JSON or urlencoded data, and other bodies stay strings; an empty body is `undefined`. `req.query` comes from the URL. `res.status()` / `res.json()` / `res.send()` behave like `@vercel/node`. An uncaught handler error returns 500 `{ error: "Server error", details }` and is logged as `[dev-api]`.
- **Env bridge:** `bridge` is a list of `[target, source]` pairs. Each copies `loadEnv` values into `process.env` (first non-empty source wins; values already in `process.env` are kept). `same(...keys)` copies keys as-is. `PLATFORM_ENV` covers `PLATFORM_SUPABASE_*` with `VITE_PLATFORM_*` fallbacks, plus `OPENAI_API_KEY`. Apps that need more keys list them explicitly: the hub (course-builder-style `VITE_SUPABASE_*` fallbacks), tau-support (`LMS_*`, `TAU_*`, `VITE_SUPABASE_URL` → `TAU_SUPABASE_URL`), video-curator (legacy `VITE_OPENAI_*`) and course-builder.
- **Import by relative path** (`../../packages/dev-api/src/index`), not by package name. Vite bundles the config with esbuild, and a workspace import would make Node try to load raw `.ts` from `node_modules`. The package imports nothing from `vite` at runtime and uses structural types, because Vite 5 and Vite 8 (video-curator) coexist.
- `apply: "serve"`: the plugin never runs during `vite build`, and nothing in it ships to Vercel.
- Windows corporate TLS: only the hub and tau-support import `packages/auth/src/devTls.ts`. In the other apps, Node calls to Platform Auth can fail locally with 503 "Cannot reach Platform Auth…" (see [security.md](./security.md#local-windows--corporate-tls-proxy)).

---

## Step 8 — Deploy to Vercel

Create one Vercel project per app. For each app:

1. Go to vercel.com → New Project → Import your Git repo
2. Set **Root Directory** to `apps/hub` (or `apps/tool-name`)
3. Prefer putting install/build/output in that app’s `vercel.json` (copy from an existing standalone app such as `apps/video-curator/vercel.json` and change the `--filter` name):
   - **Install Command:** `cd ../.. && pnpm install`
   - **Build Command:** `cd ../.. && pnpm --filter @workspace/auth build && pnpm --filter @workspace/ai-client build && pnpm build --filter <app-name>`
   - **Output Directory:** `dist`
   - **SPA rewrites** (required for Platform Auth handoff): `"/((?!api/).*)" → "/index.html"` so `/auth/callback` serves the Vite app
4. Ensure **Include source files outside of the Root Directory in the Build Step** is enabled (needed for `packages/*`)
5. Prefer a **team Shared** `OPENAI_API_KEY` (exact name; server-side — not `VITE_*`). Create it once under Team Settings → Environment Variables, then **Link to Projects** for each app that calls OpenAI (tau-support, video-curator, virtual-support, and the hub for Drupal Helper Page QA). Enable Production (and Preview if needed). After linking or changing env vars, **Redeploy** — existing deployments do not pick them up. Do not also add a project-level `OPENAI_API_KEY` unless you intend to override Shared (“Overridden by Project” means the project value wins). Also link shared `VITE_PLATFORM_*` (and `PLATFORM_SUPABASE_SERVICE_ROLE_KEY` on hub/tau).
6. Deploy — confirm the new project is linked to the shared key (Team Settings → Shared env → linked projects). Hub `tools.config.ts` `url` must match the live `*.vercel.app` hostname. For tools hosted inside the hub (no separate project), use `hubPath` instead of `url`.

Each app’s `vercel.json` includes an `ignoreCommand` so builds still run when `pnpm-lock.yaml`, `packages/ui`, `packages/config`, `packages/ai-client`, or `packages/auth` change (Vercel Root Directory alone would otherwise skip those commits). Lockfile-only fixes must be listed there or installs stay broken while Vercel skips the deploy. After changing Hub nav URLs in `packages/ui/src/hub.ts`, redeploy every tool app (or push a commit that touches that app / shared packages).

Shared packages are referenced with **`workspace:*`** in every app/package `package.json` (never `file:`). Vercel builds use `pnpm install` from the monorepo root (`vercel.json` install/build commands); `@workspace/auth` and `@workspace/ai-client` are built to CJS `dist/` before the app so serverless functions do not import raw `.ts`.

**Vercel `api/` TypeScript rules:** Vercel typechecks serverless files with NodeNext (not the Vite `bundler` tsconfig). Handlers must import `VercelRequest` / `VercelResponse` from `@vercel/node` (add it as a devDependency) and may need `/// <reference types="node" />`. Relative ESM imports need an explicit `.js` extension (e.g. `from '../server/foo.js'` even when the source file is `.ts`). Catch blocks should narrow `unknown` with `instanceof Error` before reading `.message`.

Repeat for each tool. Each gets its own URL like `hub.vercel.app`, `tool-auth.vercel.app`, etc.

After deploying, update `apps/hub/src/tools.config.ts` with the real Vercel tool URLs. `HUB_PROD_URL` in `packages/ui/src/hub.ts` is already set to the live hub (`https://ai-tools-tauonline.vercel.app`); override per app with `VITE_HUB_URL` if the public domain differs.

---

## How to Add a Tool

**Default: a tool hosted inside the hub** (no new Vercel project), like `dictionary-tool` and `drupal-tool`. Follow [`apps/tool-starter/SKILL.md`](../../apps/tool-starter/SKILL.md) — the step-by-step guide for coding agents. `apps/tool-starter` is the template for this kind of tool; it is not listed on the hub.

**Rare: a standalone tool** with its own Vercel project (only when it needs its own server setup, e.g. its own database or long-running functions). There is no template for this any more; copy an existing standalone app such as `apps/video-curator`:

1. Copy the app folder to `apps/tool-myname/` (keep `agents/`), rename `"name"` in `package.json`, and pick a free Vite port
2. Keep `api/chat.ts` only if the tool uses AI: set `TOOL_ID` and add tasks to `packages/ai-client/src/server/tasks.ts`, then add the app to the chat-route list in `packages/ai-client/src/vercel.test.ts`
3. Ensure `public/favicon.png` matches `apps/hub/public/favicon.png`
4. Add an entry to `apps/hub/src/tools.config.ts` with both `url` (Vercel) and `devUrl` (`http://localhost:<port>`); add the id to `PLATFORM_TOOL_IDS` and the DB check constraint (see SKILL.md Step 4)
5. Create a new Vercel project pointing to `apps/tool-myname` and link the team shared `OPENAI_API_KEY` if it uses AI (see Step 8 above)
6. Update the `url` field in `tools.config.ts` with the live Vercel URL

Every tool app must keep an `apps/<tool>/agents/` folder for Cursor agent docs (specs, phase flows). Monorepo-wide docs stay in repo-root `agents/workspace/`.

---

## Design Rules (For All Tools)

These rules are mirrored from Video Curator (`apps/video-curator`) and must be respected in every app:

**Mode:** Light mode only. Do not add dark-mode themes or `.dark` body styles.

**Colors:** Always use tokens from `packages/config/tailwind.base.ts`. Primary actions match Video Curator exactly: `bg-black text-white hover:bg-gray-900` (also available as `brand-500` / `brand-600`). Use `surface-*` or Tailwind `gray-*` for chrome/text/borders. Semantic colors (`success`, `danger`, etc.) only for status. Use `accent.*` for categorical data (section spines, charts) — same palette as Video Curator `SECTION_COLORS`. Never use purple as a brand/primary color.

**Typography:** System sans-serif only (`font-body` / `font-display`). Use `text-sm` for body and UI labels, `text-xs` for hints and metadata, `font-semibold` for labels and primary buttons. Prefer `tracking-tight` on page titles. Avoid custom webfonts (no Inter / JetBrains Mono).

**Spacing:** Stick to the 4px grid. Use `gap-4` or `gap-6` between major sections, `gap-3` within a card, `gap-1.5` between a label and its input.

**Borders and radius:** Sharp corners by default — do not use Tailwind `rounded*` utilities except:
- `rounded-control` (`6px`) for buttons, tabs, upload cards, badges
- `rounded-timeline` (`3px`) for timeline / editing-software chrome
- `rounded-full` for spinners only

Cards and panels are square with `border border-surface-200`. Active/uploaded states use `border-surface-900` or `border-black` with `bg-surface-50`. Disabled controls use `border-surface-200 bg-surface-50 text-surface-500`.

**Shadows / effects:** No gradients. No heavy shadows (`shadow-*` tokens are `none`). Hover feedback is border/background contrast, not elevation.

**Icons:** Never use emojis anywhere in the UI (labels, cards, buttons, empty states, status, docs screenshots of the product UI, etc.). Use black-and-white icons only — monochrome SVG (or equivalent) that inherit `currentColor` / black–white–gray tokens. No colored icons, no emoji-as-icon shortcuts.

**The `PageLayout` component is mandatory.** Every tool must use it. It provides the top nav bar with the Hub link and ensures visual consistency across tools. Full-bleed tools (e.g. Video Curator) should pass `maxWidth="full"` and `padded={false}`.

**AI loading states:** Always show a `Spinner` while waiting for the AI. Always show errors in a red-tinted `Card`. Never leave the UI in a silent broken state.

