# Drupal Helper: Page QA feature plan

Status: **built** (phases 1 to 3, 2026-11-29). Branch: `feature/drupal-tool`.

What shipped differs from the plan in a few places:

- AI task ids follow the registry convention `<toolId>.<task>`: `drupal-tool.proofread`,
  `drupal-tool.link-match`, `drupal-tool.spec-compare`.
- Server logic lives in `apps/hub/server/drupalQa/` (`handler.ts`, `safeFetch.ts`); the route is
  `apps/hub/api/drupal-qa.ts`. The client-side checks live in `apps/drupal-tool/src/qa/`.
- The spec upload accepts `.docx` only (PDF is not supported yet).
- The checklist is a code file (`src/qa/checklist.ts`), shown read-only under the **צ'קליסט** tab
  and exportable as Word or PDF. Heading and link colours are a first guess and need
  confirming with the content team.
- PDF export uses the browser print dialog (a printable page opens in a new window).
- The shared header, side menu and footer are not checked: only `#block-system-main`. For
  example, `Fink, 2003.pdf` on `/Peer_Viewing` sits in the side menu and is not reported.
- Tests: `apps/drupal-tool/src/qa/qa.test.ts`, `apps/hub/server/drupalQa/handler.test.ts`, and
  live cases in `packages/ai-client/scripts/tools.smoke.ts`.

A third mode in Drupal Helper, **בדיקת QA**. A staff member pastes the address of a live page on
`https://innovative-learning.tau.ac.il/` and gets a QA report:

1. **Text:** spelling mistakes, typos and formatting slips in the page content.
2. **Colour:** every piece of body text is in an allowed colour (black for body text).
3. **Links:** every link works and points to the page its text promises.
4. **Spec match (later phase):** the live page matches a Word/PDF implementation spec.

The rules come from a **QA checklist** that lives in the tool and can be exported as a
document for content editors.

---

## 1. What we know about the site

Checked on 2026-11-29 against the homepage and `/Peer_Viewing`.

| Fact | Consequence for the tool |
|---|---|
| Drupal 7 (`<meta name="Generator" content="Drupal 7">`), theme `theme-tau-v2` | Pages are server-rendered HTML. A plain server `fetch` gets the full content. No headless browser needed. |
| Hebrew, `dir_rtl`, `i18n-he` | Proofreading is Hebrew first (with English fragments). Report UI is RTL. |
| Content lives in `#block-system-main` (inside `#main-content`) | Check only that region. Header, menu and footer are shared and checked separately (or skipped). |
| Editors set colour inline: `style="color:#000000; font-size:16px"` | Colour problems often come from inline styles, not the theme. Check both the computed colour and the raw `style` attribute. |
| CSS is aggregated (`/sites/default/files/advagg_css/css__*.css`) | Computed colour needs the real stylesheets. Load them in a sandboxed frame (see 4.3). |
| Pages are public (no login) | No credentials needed. The server only fetches the allowed host. |

Real issues already on `/Peer_Viewing`. These become test fixtures:

- `style="color:#; background-color:#"`: an empty colour value.
- `href="http://mailto:innovtl@tauex.tau.ac.il"`: broken email link.
- `href=".../Fink, 2003.pdf"`: an unencoded space in a file address.

---

## 2. Where it lives

Drupal Helper is **hub-hosted**: its source is in `apps/drupal-tool`, but it runs inside the hub
deployment at `/drupal-tool`. It has **no `api/` folder and no Vercel project of its own**. So:

| Part | Location |
|---|---|
| UI (new mode, report, checklist) | `apps/drupal-tool/src/...` |
| Server route (fetch page, check links, run AI) | `apps/hub/api/drupal-qa.ts` (new). Hub functions are deployed by the hub. |
| AI tasks | `packages/ai-client/src/server/tasks.ts` (task registry), `toolIds: ["drupal-tool"]` |
| Pure check logic (shared by server and tests) | `apps/drupal-tool/src/qa/` (no DOM-only or Node-only imports in the shared files) |
| Docs | this file, then `mvp-spec.md`, `apps/hub/src/components/admin/toolDocs.ts`, `agents/workspace/ai-api-flow.md` |

### Step 0: AI task registry (done 2026-11-29)

`feature/ai-api-restructure` was merged into `main`, and `main` was merged into this branch.
The task registry (`createChatRoute`, `runChat`, `tasks.ts`, strict JSON schemas) is now
available here.

The restructure **removed the hub's AI wiring**: `apps/hub/api/chat.ts` is gone, the hub no
longer depends on `@workspace/ai-client`, and `apps/hub/vercel.json` no longer builds it. The
QA route needs AI on the hub, so step 1.6 must:

- add `"@workspace/ai-client": "workspace:*"` to `apps/hub/package.json`
- add `pnpm --filter @workspace/ai-client build` to the hub `buildCommand` (before the hub build)
- make sure the hub Vercel project still has `OPENAI_API_KEY` linked (it was used by the old
  hub chat route)
- call `runChat(request, { toolId: "drupal-tool" })` from `api/drupal-qa.ts` (no public hub
  `/api/chat` is needed)

---

## 3. User flow

1. Open Drupal Helper and choose **בדיקת QA** (third segment in the mode toggle).
2. Paste a page address. Only addresses on `innovative-learning.tau.ac.il` are accepted. A
   path like `/Peer_Viewing` is accepted too and expanded.
3. Press **הרצת בדיקה**. Progress shows each stage: fetching the page, colours, links,
   proofreading.
4. The report shows:
   - a summary row: score, count of errors, warnings and passes for each section
   - one section per check (טקסט, צבעים, קישורים), each finding with severity, the
     problem, the exact text or link, a suggested fix, and a **הצג בעמוד** button that
     highlights the element in the page preview
   - a page preview (the sandboxed frame) beside or below the findings
5. Export the report: **הורדת PDF** (print stylesheet) and, in phase 2, **הורדת Word**.
6. Users can mark a finding as **לא בעיה**. It's hidden from the score for this run (no
   storage in phase 1).

---

## 4. Design

### 4.1 Server route: `apps/hub/api/drupal-qa.ts`

One function with an `action` field, which keeps the hub's function count low. It's wrapped
in `withPlatformAuth(handler, { toolId: "drupal-tool" })`.

| `action` | Input | Output |
|---|---|---|
| `fetch-page` | `{ url }` | `{ finalUrl, status, html, title, fetchedAt }`. The HTML is the full page (the client strips it). |
| `check-links` | `{ links: { href, text }[] }` (≤ 40 per call; the client batches) | per link: `{ href, status, finalUrl, redirects, contentType, targetTitle?, targetH1?, error? }` |
| `proofread` | `{ blocks: { id, text }[] }` (≤ ~6k characters per call; the client batches) | `{ issues: [...] }` from the AI task |
| `link-match` | `{ pairs: { id, linkText, context, targetTitle, targetH1 }[] }` | `{ verdicts: [...] }` from the AI task |

Security rules (required):

- **Host allowlist** for `fetch-page`: `https:` (or `http:`, upgraded) and host exactly
  `innovative-learning.tau.ac.il`. Reject everything else with 400. Re-check the host after
  every redirect (`redirect: "manual"`, follow at most 5 times).
- **`check-links` reaches other sites**, because pages link to YouTube, Zoom and so on. To
  avoid making requests into private networks: resolve the host and refuse private, loopback
  and link-local addresses (10/8, 172.16/12, 192.168/16, 127/8, 169.254/16, ::1, fc00::/7).
  Allow `http(s)` only. Never send cookies or auth headers. Use a generic User-Agent
  (`DrupalHelperQA/1.0`).
- Limits: 8 s timeout per request, 6 concurrent requests, body read capped at 2 MB (page)
  and 64 KB (link targets: enough for `<title>`/`<h1>`), at most 300 links per page.
- Use `HEAD` first and fall back to `GET` on 405/403/501 (many servers refuse HEAD).
- Set `maxDuration` for `api/drupal-qa.ts` in `apps/hub/vercel.json` (60 s).
- Per-user rate limit: reuse whatever `runChat` already does for AI calls. For fetches, a
  cap of 300 link checks per request is enough for now.

### 4.2 Extracting content (client, `src/qa/extract.ts`)

- Parse the fetched HTML with `DOMParser` (`text/html`). Scripts never run there.
- Content root: `#block-system-main` (fallback `#main-content`, then `#content`).
- Text blocks: walk block elements (`p, li, h1–h6, td, th, blockquote, figcaption, a.button`).
  Each block gets a stable id (`b12`) and a CSS path for highlighting.
- Links: every `a[href]` in the content root, with text, `title`, `target`, the nearby
  sentence and its CSS path. Resolve relative addresses against the page address.

### 4.3 Colour check (client, `src/qa/colors.ts`)

Computed colour needs the site's CSS, so:

1. Build a cleaned copy of the page: remove `<script>`, `<noscript>`, `on*` attributes,
   `<iframe>`, `<object>`, `<embed>` and `<form>` actions. Add
   `<base href="https://innovative-learning.tau.ac.il/">` so the aggregated stylesheets load.
2. Put it in `<iframe sandbox="allow-same-origin" srcdoc="...">`. There's no `allow-scripts`,
   so nothing on the page can run. `allow-same-origin` lets the tool read
   `contentDocument` and call `getComputedStyle`.
3. After `load` (and `document.fonts.ready`), for every text node with visible text inside
   the content root, read `getComputedStyle(parent).color` and normalise it to `#rrggbb`.
4. Classify each element by role: body text, heading, link, button and highlight. Compare
   with the checklist's allowed colours for that role.
5. Separately, scan raw `style` attributes for broken values (`color:#`, `color:;`,
   invalid hex) and for inline colours that differ from the checklist even when the computed
   result happens to be fine.
6. Also check `background-color` contrast (WCAG AA 4.5:1) as a warning. It comes almost free.

Notes:

- The hub sends `X-Frame-Options: DENY` and `frame-ancestors 'none'`. Those stop the **hub**
  from being framed by other sites. They don't block a `srcdoc` frame inside the hub. Check
  this in step 1.4.
- If a stylesheet fails to load, the report says so. A colour check without the site's CSS
  is not trusted.

### 4.4 Link check (`src/qa/links.ts` rules + server `check-links`)

Rules that need no request (instant):

- `http://mailto:` / `https://mailto:`, `mailto:` with an invalid address
- empty `href`, `href="#"`, `javascript:`
- unencoded spaces or Hebrew in the path (warning: works in browsers, breaks in some email
  clients and copy-paste)
- `http://` instead of `https://`
- link to the Drupal admin or edit pages (`/node/123/edit`, `/user/login`)
- old or staging hosts (list kept in the checklist)
- file links (`.pdf`, `.docx`, `.pptx`, `.xlsx`) without `target="_blank"`, if the checklist
  requires it
- duplicate links with different text, or the same text going to different addresses

Network results:

- 4xx/5xx and timeouts: **error**
- redirects: **warning** with the final address (internal redirect chains are often
  renamed pages)
- an internal link that ends on the site's 404 or "page not found" template (Drupal
  sometimes returns 200): detect by the target's `<title>` or body class
- `content-type` doesn't match the extension (a `.pdf` link that returns HTML)

"Linked to the correct page": for internal links (and external ones with a readable title),
the AI task `drupal-qa-link-match` compares the link text and nearby sentence with the
target's title and `<h1>`. It returns `match | unclear | mismatch` and a short reason.
Only `mismatch` is a warning, so it doesn't create noise.

### 4.5 Proofreading

Rules that need no AI (`src/qa/text.ts`):

- double spaces, a space before punctuation, missing space after punctuation
- repeated words (`של של`)
- mismatched brackets and quotes, mixed `"`/`״` in one block
- Latin letters inside a Hebrew word (keyboard-layout slips like `שלוםt`)
- the em dash and en dash rule (site copy convention, if the checklist enables it)
- preferred spellings and banned words from the checklist (e.g. how TAU unit names are
  written)

AI task `drupal-qa-proofread` (Hebrew and English):

- input: an array of `{ id, text }` blocks plus the checklist's preferred spellings
- output (strict JSON): `issues: { blockId, quote, suggestion, kind: "spelling" | "grammar" |
  "punctuation" | "wording", confidence: "high" | "medium" | "low", explanation }[]`
- the system prompt says: report only real mistakes; don't rewrite style; keep the original
  meaning; `quote` must be an exact substring of the block text.
- the client **checks** that every `quote` appears in its block. Drop the ones that don't
  (this guards against made-up quotes).
- `low` confidence goes under a collapsed **ייתכן** group instead of the main list.

### 4.6 AI tasks to add (`packages/ai-client/src/server/tasks.ts`)

| Task | Model | Temperature | Output |
|---|---|---|---|
| `drupal-qa-proofread` | `gpt-4o` (Hebrew quality matters) | 0 | strict JSON, schema above |
| `drupal-qa-link-match` | `gpt-4o-mini` | 0 | strict JSON `verdicts: { id, verdict, reason }[]` |
| `drupal-qa-spec-compare` (phase 3) | `gpt-4o` | 0 | strict JSON, see 6 |

All have `toolIds: ["drupal-tool"]`. The server route calls `runChat(request, { toolId:
"drupal-tool" })` after its own auth check. Record parity snapshots and add `tasks.test.ts`
cases like the existing tasks.

### 4.7 The QA checklist (`src/qa/checklist.ts`)

The same pattern as `componentBank.ts`: a typed data file that drives the checks.

```ts
type QaChecklist = {
  version: string;
  colors: {
    body: string[];          // ["#000000"]
    heading: string[];       // from the theme, confirm with the team
    link: string[];
    button: string[];        // e.g. "#00c0f3" bg + "#ffffff" text (component bank)
    tolerance: number;       // colour distance allowed, e.g. 0 or ΔE 2
  };
  links: {
    requireHttps: boolean;
    filesOpenInNewTab: boolean;
    blockedHosts: string[];  // old or staging hosts
  };
  text: {
    preferredSpellings: { wrong: string; right: string }[];
    bannedPhrases: string[];
    forbidDashes: boolean;
  };
  structure: {
    requireH1: boolean;
    requireContactLink: boolean;
  };
};
```

- Each rule has a Hebrew label and explanation, so the same data renders:
  - the **checklist view** inside the tool (read-only in phase 2)
  - the **exported checklist document** (Word/PDF) for content editors
  - the report's "rule" line under each finding
- Phase 1 ships with defaults. Phase 2 adds the view and export. If the team wants to edit
  it in the UI without a code change, store it in Supabase later (out of scope here).

---

## 5. Files (phases 1 and 2)

```
apps/drupal-tool/src/
├── App.tsx                         ← add "qa" mode to ToolMode + ModeToggle
├── components/qa/
│   ├── QaPanel.tsx                 ← URL input, run button, progress, report
│   ├── QaReport.tsx                ← summary + sections + export buttons
│   ├── QaFindingRow.tsx
│   ├── PagePreviewFrame.tsx        ← sandboxed srcdoc iframe + highlight
│   └── ChecklistView.tsx           ← phase 2
├── qa/
│   ├── types.ts                    ← Finding, Severity, CheckSection, QaReport
│   ├── checklist.ts                ← defaults (4.7)
│   ├── url.ts                      ← normalise + host allowlist (shared with server)
│   ├── extract.ts                  ← content root, blocks, links
│   ├── sanitize.ts                 ← build safe srcdoc
│   ├── colors.ts                   ← computed + inline colour checks, contrast
│   ├── links.ts                    ← offline link rules
│   ├── text.ts                     ← offline text rules
│   ├── runQa.ts                    ← orchestrates stages, batching, progress
│   ├── api.ts                      ← calls /api/drupal-qa with the platform token
│   ├── exportPdf.ts                ← print stylesheet + window.print
│   └── exportDocx.ts               ← phase 2 (`docx` package)
└── qa/__fixtures__/peer-viewing.html
apps/hub/api/drupal-qa.ts           ← server route (4.1)
apps/hub/api/_lib/safeFetch.ts      ← allowlist, private-IP guard, timeouts, size caps
apps/hub/vercel.json                ← maxDuration for drupal-qa
packages/ai-client/src/server/tasks.ts  ← new tasks
```

Check how the hub mounts `api/_lib` files. If underscore folders are not treated as
non-routes there, put the helper in `apps/drupal-tool/src/qa/server/` and import it.

---

## 6. Phase 3: compare with a page spec

The user uploads the page's implementation document (`.docx` or `.pdf`).

- Extract on the client: `mammoth` (docx → HTML, keeps headings, lists and links) and
  `pdfjs-dist` (PDF → text). Both load lazily so the bundle doesn't grow.
- Deterministic comparison:
  - normalise both texts (Hebrew niqqud, quote styles, whitespace)
  - paragraph-level diff (`diff` package, or a small LCS): missing, extra or changed
    paragraphs, shown side by side
  - links in the spec vs links on the page: missing links, or a different target for the
    same text
  - headings order
- AI task `drupal-qa-spec-compare`: plain-language requirements in the spec ("the button
  goes to the registration form", "the image comes after the first paragraph") are checked
  against the extracted page structure → `requirements: { quote, status: "met" | "not_met"
  | "unclear", evidence }[]`.
- Optional: a **spec template** (Word) that editors fill in, with fixed headings (page
  title, address, sections, links table, colours). Structured specs make phase 3 far more
  reliable than free text. It can be generated from the same checklist data.

---

## 7. Phases and steps

### Phase 1: page QA report (MVP)

1. **0:** bring in the AI task registry (section 2). **Done.**
2. **1.1:** `qa/types.ts`, `qa/checklist.ts` defaults, `qa/url.ts` with tests.
3. **1.2:** `api/drupal-qa.ts` with `fetch-page` and `safeFetch` (allowlist, redirects, caps)
   plus tests (mocked `fetch`).
4. **1.3:** `extract.ts` and `links.ts` / `text.ts` offline rules, tested against
   `peer-viewing.html` (it must find the three known issues).
5. **1.4:** `sanitize.ts` and `PagePreviewFrame.tsx` and `colors.ts`. Check in the browser
   that the site CSS loads in the frame and colours read correctly when the tool runs inside
   the hub.
6. **1.5:** `check-links` action, batching and concurrency, a 404-template check.
7. **1.6:** add `@workspace/ai-client` back to the hub (section 2), AI tasks
   `drupal-qa-proofread` and `drupal-qa-link-match`, the `proofread` and `link-match`
   actions, quote verification on the client.
8. **1.7:** UI: mode toggle, `QaPanel`, `QaReport`, highlight in preview, PDF export.
9. **1.8:** docs: `mvp-spec.md`, `toolDocs.ts`, `ai-api-flow.md` task list, this file's status.

**Done when:** pasting `https://innovative-learning.tau.ac.il/Peer_Viewing` produces a report
that lists at least the empty colour style, the `http://mailto:` link and the unencoded PDF
address. Each finding can be highlighted in the preview, the PDF export works, and the run
takes under ~60 s.

### Phase 2: checklist as a document

1. `ChecklistView.tsx` (read-only, grouped, Hebrew).
2. Export the checklist as Word (`docx`) and PDF (print).
3. Export the report as Word.
4. Confirm colour and spelling rules with the content team and update the defaults.

### Phase 3: spec comparison

Section 6. Start with `.docx` only, then add PDF.

### Later (not planned in detail)

- Check a whole section: crawl links under a path prefix, give one combined report.
- Save reports (Supabase) and compare a page with its last run.
- Check the shared header and footer once per site, not once per page.

---

## 8. Tests

- Unit (vitest, `apps/drupal-tool`): `url`, `extract`, `links`, `text`, `colors` (colour
  parsing, distance, contrast), `checklist` shape.
- Fixture: a saved copy of `/Peer_Viewing` (strip personal emails if any, keep the broken
  patterns).
- Server: `drupal-qa.ts` with mocked `fetch`: allowlist rejects other hosts, redirect to an
  outside host is refused, private-IP link is refused, caps and timeouts.
- AI: task registry tests and parity snapshot for the new tasks; quote verification drops
  made-up quotes.
- Manual, in the hub (`pnpm dev`, `/drupal-tool`): run against 3 to 5 real pages of
  different types (homepage, workshop page, a page with many PDFs).

---

## 9. Open decisions

| Decision | Default if nobody decides |
|---|---|
| Allowed colours for headings, links and buttons | Read them from the current theme on 5 pages and ask the team to confirm. |
| Check header and footer or only page content | Only `#block-system-main`. |
| Should external links get the "correct page" AI check | Internal only in phase 1. |
| Who can run it | Same as Drupal Helper today (`drupal-tool` tool access). |
| Report language | Hebrew UI, findings in Hebrew. |

## Copy rule

User-facing text must not use em dashes or en dashes (see `README.md`). This file is an
internal doc.
