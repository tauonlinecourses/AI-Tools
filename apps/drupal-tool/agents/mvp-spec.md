# Drupal Helper — MVP spec

## Status

Catalog status: `beta` (openable on this branch; publish by merging). Hub-hosted at `/drupal-tool`.

## Planned product

1. **Component bank** — reusable Drupal-ready HTML/CSS snippets with one-click copy to clipboard.
2. **Image generator** — upload an image, mask it with a site style from the PowerPoint image styles deck, download a PNG (see [`image-generator.md`](./image-generator.md)).
3. **Page QA** — QA report for a live page on innovative-learning.tau.ac.il (see [`qa-plan.md`](./qa-plan.md)).

## Current UI

- Hebrew `PageLayout` shell.
- Centered main container: **94% × 92%** of the area under the hub header (`calc(100vh - 3rem)` stage) for every mode. Inline `width`/`height` so sizing is reliable when hub-hosted. Mode toggle on top; content fills the rest and scrolls if needed.
- RTL order: **בנק רכיבים** (right), **מחולל תמונות**, **בדיקת QA** (left). Active segment is black/white (course-builder segmented pattern).
- Toggle switches page body between `ComponentBankPanel`, `ImageGeneratorPanel`, and `QaPanel`.
- Default mode: `components` (בנק רכיבים).
- `PageLayout` uses `maxWidth="full"` + `padded={false}`.

### בנק רכיבים (implemented)

- Data: `src/data/componentBank.ts` — `{ id, title, description?, html, fields: { href, text }, editables? }`. `html` uses `{{href}}` / `{{text}}` placeholders; `renderComponentHtml` fills them for preview + copy.
- UI: `src/components/ComponentBankPanel.tsx` — vertical list of sections (no page-level title/subtitle; the mode toggle already labels the page).
- Each section: title + **העתקת HTML**; **preview** + **settings** inputs (קישור הכפתור, טקסט הכפתור). Changing inputs updates live preview and the copied HTML.
- Raw HTML script pane is **hidden** (not deleted) via `SHOW_HTML_SCRIPT_SECTION = false`.
- User-facing copy must not use em/en dashes (`—` / `–`).

### בדיקת QA (implemented)

- Third segment in the mode toggle (leftmost in RTL). Same outer container size as the other modes.
- Top row (RTL): URL / Word upload / AI / run on the **right**; stage pills next; **צ'קליסט** toggle at the **far left**. No separate "בדיקת עמוד" tab. Toggling צ'קליסט swaps the body to the rules list.
- Report: score, counts (click to filter), sections טקסט / צבעים / קישורים / מבנה / התאמה למסמך each with a section colour (`SECTION_COLORS`). All active findings with a selector are marked on the preview by default in that section’s colour; clicking a finding row scrolls to that element and gives it a stronger focus ring (`qa-highlight-focus`) without clearing the others; **לא בעיה** hides a finding from the score, exports, and preview marks. Export to PDF (print) or Word.
- Server: hub route `apps/hub/api/drupal-qa.ts` (`drupal-tool` access). AI tasks: `drupal-tool.proofread`, `drupal-tool.link-match`, `drupal-tool.spec-compare`.
- Full design and limits: [`qa-plan.md`](./qa-plan.md).

### מחולל תמונות (implemented)

- Styles: עיגול, שלושה עיגולים, עיגול עם מסגרת מצטיינים. Masks and the laurel overlay are extracted from the PowerPoint deck by `scripts/extract_image_styles.py` into `src/imageGen/generated/`.
- One image at a time: upload or drag-and-drop, drag/zoom/rotate inside the mask, download a transparent PNG or a JPEG on #F7F7F7. Browser only, no server or AI.
- Full design, files and how to add a style: [`image-generator.md`](./image-generator.md).

No separate Vercel project.

## IDs

| Field | Value |
|---|---|
| Hub / auth id | `drupal-tool` |
| Hub path | `/drupal-tool` |
| Package | `apps/drupal-tool` |
| Vite port (standalone) | `5181` |
