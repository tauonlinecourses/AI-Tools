/**
 * Build OneNote-compatible exports from Virtual Support pages.
 *
 * Word (.docx) and HTML share the same page shape: title → Hebrew date →
 * time → body (no page breaks), matching what onenoteImport.ts expects on
 * re-import of the Word file.
 */

import { sanitizeForDisplay } from "./docHtml";
import type { Document, Folder } from "./types";

const HE_WEEKDAYS = [
  "יום ראשון",
  "יום שני",
  "יום שלישי",
  "יום רביעי",
  "יום חמישי",
  "יום שישי",
  "יום שבת",
] as const;

const HE_MONTHS = [
  "ינואר",
  "פברואר",
  "מרץ",
  "אפריל",
  "מאי",
  "יוני",
  "יולי",
  "אוגוסט",
  "ספטמבר",
  "אוקטובר",
  "נובמבר",
  "דצמבר",
] as const;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Hebrew OneNote-style date line from a Date (local calendar). */
export function formatOneNoteDate(date: Date): string {
  const weekday = HE_WEEKDAYS[date.getDay()] ?? "יום ראשון";
  const month = HE_MONTHS[date.getMonth()] ?? "ינואר";
  return `${weekday} ${date.getDate()} ${month} ${date.getFullYear()}`;
}

/** OneNote-style 24h time line (`12:03`). */
export function formatOneNoteTime(date: Date): string {
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

export type ExportPageInput = {
  title: string;
  body: string;
  updatedAt: string;
};

// Typography of a OneNote "Export → Word" file: Calibri 11pt body,
// Calibri Light 20pt page title, grey Calibri 10pt date/time lines.
const BODY_FONT = "Calibri";
const BODY_FONT_HALF_POINTS = 22;
const TITLE_STYLE = "font-family: Calibri Light; font-size: 20pt";
const META_STYLE = "font-size: 10pt; color: #666666";

/** Concatenate pages as OneNote section HTML (title/date/time + body each). */
export function buildExportHtml(pages: ExportPageInput[]): string {
  const parts: string[] = [];
  for (const page of pages) {
    const when = new Date(page.updatedAt);
    const safeDate = Number.isNaN(when.getTime()) ? new Date() : when;
    const title = page.title.trim() || "ללא כותרת";
    parts.push(`<p style="${TITLE_STYLE}">${escapeHtml(title)}</p>`);
    parts.push(`<p style="${META_STYLE}">${escapeHtml(formatOneNoteDate(safeDate))}</p>`);
    parts.push(`<p style="${META_STYLE}">${escapeHtml(formatOneNoteTime(safeDate))}</p>`);
    const body = sanitizeForDisplay(page.body).trim();
    if (body) parts.push(body);
  }
  return parts.join("");
}

/**
 * Order selected document ids by folder position then page position
 * (same order as מקורות). Unfiled pages come after all folders.
 */
export function orderDocumentsForExport(
  selectedIds: ReadonlySet<string>,
  folders: Folder[],
  documents: Document[]
): Document[] {
  const byId = new Map(documents.map((d) => [d.id, d]));
  const selected = [...selectedIds]
    .map((id) => byId.get(id))
    .filter((d): d is Document => Boolean(d));

  const folderIndex = new Map(folders.map((f, i) => [f.id, i]));

  return selected.sort((a, b) => {
    const aFolder = a.folderId != null && folderIndex.has(a.folderId)
      ? folderIndex.get(a.folderId)!
      : folders.length;
    const bFolder = b.folderId != null && folderIndex.has(b.folderId)
      ? folderIndex.get(b.folderId)!
      : folders.length;
    if (aFolder !== bFolder) return aFolder - bFolder;
    if (a.position !== b.position) return a.position - b.position;
    return a.createdAt.localeCompare(b.createdAt);
  });
}

/** Fetch remote images and rewrite src to data URIs; leave failures as-is. */
export async function inlineImagesAsDataUris(html: string): Promise<{
  html: string;
  failed: number;
}> {
  if (typeof DOMParser === "undefined" || !html.includes("<img")) {
    return { html, failed: 0 };
  }
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild;
  if (!root) return { html, failed: 0 };

  let failed = 0;
  const imgs = Array.from(root.querySelectorAll("img"));
  await Promise.all(
    imgs.map(async (img) => {
      const src = img.getAttribute("src");
      if (!src || src.startsWith("data:")) return;
      try {
        const res = await fetch(src);
        if (!res.ok) {
          failed += 1;
          return;
        }
        const blob = await res.blob();
        const dataUri = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(reader.error ?? new Error("read failed"));
          reader.readAsDataURL(blob);
        });
        img.setAttribute("src", dataUri);
      } catch {
        failed += 1;
      }
    })
  );

  return { html: root.innerHTML, failed };
}

export type ExportFormat = "docx" | "html";

export function exportFilename(
  now = new Date(),
  format: ExportFormat = "docx"
): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `Virtual-TAU-export-${y}-${m}-${d}.${format}`;
}

/** Trigger a browser download for a Blob. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// --- Right-to-left post-processing ---------------------------------------
// html-to-docx has no RTL support: it never writes <w:bidi/> / <w:rtl/>, and
// it writes only the Latin variants of size/bold/italic (sz, b, i). Word
// renders Hebrew with the complex-script variants (szCs, bCs, iCs), so
// without them Hebrew loses its size and bold. These helpers patch the XML.

const HEBREW_RE = /[֐-׿]/;

/** Insert `child` before the first of `before` found in `body`, else at the end. */
function insertInOrder(body: string, child: string, before: readonly string[]): string {
  let at = body.length;
  for (const tag of before) {
    const i = body.search(new RegExp(`<w:${tag}[\\s/>]`));
    if (i !== -1 && i < at) at = i;
  }
  return body.slice(0, at) + child + body.slice(at);
}

// Elements that follow <w:bidi/> in a pPr (OOXML schema order).
const AFTER_BIDI = [
  "adjustRightInd", "snapToGrid", "spacing", "ind", "contextualSpacing",
  "mirrorIndents", "suppressOverlap", "jc", "textDirection", "textAlignment",
  "textboxTightWrap", "outlineLvl", "divId", "cnfStyle", "rPr", "sectPr", "pPrChange",
] as const;

// Elements that follow <w:rtl/> in an rPr.
const AFTER_RTL = ["cs", "em", "lang", "eastAsianLayout", "specVanish", "oMath", "rPrChange"] as const;

// Elements that follow <w:bidiVisual/> in a tblPr.
const AFTER_BIDI_VISUAL = [
  "tblStyleRowBandSize", "tblStyleColBandSize", "tblW", "jc", "tblCellSpacing",
  "tblInd", "tblBorders", "shd", "tblLayout", "tblCellMar", "tblLook",
  "tblCaption", "tblDescription", "tblPrChange",
] as const;

/** Mirror Latin run properties into their complex-script twins; mark Hebrew runs RTL. */
function patchRunProps(rPr: string, hebrew: boolean): string {
  let out = rPr;
  if (/<w:b\/>/.test(out) && !/<w:bCs[\s/>]/.test(out)) out = out.replace("<w:b/>", "<w:b/><w:bCs/>");
  if (/<w:i\/>/.test(out) && !/<w:iCs[\s/>]/.test(out)) out = out.replace("<w:i/>", "<w:i/><w:iCs/>");
  if (!/<w:szCs[\s/>]/.test(out)) {
    out = out.replace(/<w:sz w:val="(\d+)"\s*\/>/, (m, v: string) => `${m}<w:szCs w:val="${v}"/>`);
  }
  if (hebrew && !/<w:rtl[\s/>]/.test(out)) out = insertInOrder(out, "<w:rtl/>", AFTER_RTL);
  return out;
}

/**
 * Make every paragraph right-to-left (right-aligned, like a OneNote Hebrew
 * export), mark Hebrew runs RTL, and make tables read right-to-left.
 * Left/right alignment from the editor becomes end/start: in a right-to-left
 * paragraph Word reads "left"/"right" as start/end, which would mirror it.
 * Takes and returns word/document.xml text.
 */
export function applyRtlToDocumentXml(xml: string): string {
  // Paragraphs: add <w:bidi/> (creating the pPr if needed).
  let out = xml.replace(
    /<w:p(\s[^>]*)?>(\s*)(<w:pPr>([\s\S]*?)<\/w:pPr>|<w:pPr\/>)?/g,
    (_m, attrs: string | undefined, ws: string, _full, pPrBody: string | undefined) => {
      const open = `<w:p${attrs ?? ""}>${ws}`;
      if (pPrBody === undefined) return `${open}<w:pPr><w:bidi/></w:pPr>`;
      if (/<w:bidi[\s/>]/.test(pPrBody)) return `${open}<w:pPr>${pPrBody}</w:pPr>`;
      return `${open}<w:pPr>${insertInOrder(pPrBody, "<w:bidi/>", AFTER_BIDI)}</w:pPr>`;
    }
  );

  // Alignment: every paragraph is now bidi, so use start (right) / end (left).
  out = out.replace(/<w:pPr>([\s\S]*?)<\/w:pPr>/g, (_m, body: string) => {
    const fixed = body.replace(
      /<w:jc w:val="(left|right)"\s*\/>/g,
      (_jc, side: string) => `<w:jc w:val="${side === "left" ? "end" : "start"}"/>`
    );
    return `<w:pPr>${fixed}</w:pPr>`;
  });

  // Runs: complex-script twins + <w:rtl/> on runs with Hebrew text.
  out = out.replace(/<w:r(\s[^>]*)?>([\s\S]*?)<\/w:r>/g, (m, attrs: string | undefined, inner: string) => {
    const text = [...inner.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((t) => t[1]).join("");
    const hebrew = HEBREW_RE.test(text);
    const open = `<w:r${attrs ?? ""}>`;
    const withPr = inner.match(/^(\s*)<w:rPr>([\s\S]*?)<\/w:rPr>/);
    if (withPr) {
      const patched = patchRunProps(withPr[2]!, hebrew);
      return `${open}${withPr[1]}<w:rPr>${patched}</w:rPr>${inner.slice(withPr[0].length)}</w:r>`;
    }
    if (!hebrew) return m;
    const rest = inner.replace(/^(\s*)<w:rPr\/>/, "$1");
    return `${open}<w:rPr><w:rtl/></w:rPr>${rest}</w:r>`;
  });

  // Tables: columns run right-to-left.
  out = out.replace(/<w:tblPr>([\s\S]*?)<\/w:tblPr>/g, (m, body: string) =>
    /<w:bidiVisual[\s/>]/.test(body)
      ? m
      : `<w:tblPr>${insertInOrder(body, "<w:bidiVisual/>", AFTER_BIDI_VISUAL)}</w:tblPr>`
  );
  return out;
}

/** Hebrew proofing language and complex-script default size in word/styles.xml. */
export function applyRtlToStylesXml(xml: string): string {
  return xml
    .replace(/w:bidi="ar-SA"/g, 'w:bidi="he-IL"')
    .replace(/<w:rPrDefault>[\s\S]*?<\/w:rPrDefault>/, (block) =>
      /<w:szCs[\s/>]/.test(block)
        ? block
        : block.replace(/<w:sz w:val="(\d+)"\s*\/>/, (m, v: string) => `${m}<w:szCs w:val="${v}"/>`)
    );
}

const IMAGE_CONTENT_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  bmp: "image/bmp",
  webp: "image/webp",
  svg: "image/svg+xml",
  tif: "image/tiff",
  tiff: "image/tiff",
  ico: "image/x-icon",
  emf: "image/x-emf",
  wmf: "image/x-wmf",
};

/**
 * Declare a content type for every file extension in the package.
 * html-to-docx declares only png/jpeg, so a GIF image (common in pasted
 * OneNote pages) makes Word report "unreadable content".
 */
export function addMissingContentTypes(contentTypesXml: string, paths: readonly string[]): string {
  const declared = new Set(
    [...contentTypesXml.matchAll(/<Default\s+Extension="([^"]+)"/gi)].map((m) => m[1]!.toLowerCase())
  );
  const missing: string[] = [];
  for (const path of paths) {
    const ext = path.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
    const type = ext ? IMAGE_CONTENT_TYPES[ext] : undefined;
    if (!ext || !type || declared.has(ext)) continue;
    declared.add(ext);
    missing.push(`<Default Extension="${ext}" ContentType="${type}"/>`);
  }
  if (!missing.length) return contentTypesXml;
  // Defaults must come before Overrides; put them right after <Types ...>.
  return contentTypesXml.replace(/<Types\b[^>]*>/, (open) => open + missing.join(""));
}

/** Apply the RTL patches and content-type fix to a generated .docx. */
async function finalizeDocx(docx: Blob | ArrayBuffer): Promise<Blob> {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(docx);
  const typesFile = zip.file("[Content_Types].xml");
  if (typesFile) {
    const paths = Object.keys(zip.files).filter((p) => !zip.files[p]!.dir);
    zip.file("[Content_Types].xml", addMissingContentTypes(await typesFile.async("string"), paths));
  }
  const docFile = zip.file("word/document.xml");
  if (docFile) zip.file("word/document.xml", applyRtlToDocumentXml(await docFile.async("string")));
  const stylesFile = zip.file("word/styles.xml");
  if (stylesFile) zip.file("word/styles.xml", applyRtlToStylesXml(await stylesFile.async("string")));
  return zip.generateAsync({ type: "blob", mimeType: DOCX_MIME });
}

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const HTML_MIME = "text/html;charset=utf-8";

/** Wrap OneNote-section body HTML in a standalone Hebrew RTL document. */
export function wrapExportHtmlDocument(bodyHtml: string): string {
  return (
    "<!DOCTYPE html>\n" +
    '<html lang="he" dir="rtl">\n' +
    "<head>\n" +
    '<meta charset="utf-8"/>\n' +
    '<meta name="viewport" content="width=device-width, initial-scale=1"/>\n' +
    "<title>Virtual TAU</title>\n" +
    "<style>\n" +
    "  body {\n" +
    `    font-family: ${BODY_FONT}, "Segoe UI", Arial, sans-serif;\n` +
    "    font-size: 11pt;\n" +
    "    line-height: 1.5;\n" +
    "    max-width: 40rem;\n" +
    "    margin: 2rem auto;\n" +
    "    padding: 0 1rem;\n" +
    "    color: #111;\n" +
    "  }\n" +
    "  img { max-width: 100%; height: auto; }\n" +
    "  a { color: #0563c1; }\n" +
    "</style>\n" +
    "</head>\n" +
    `<body>\n${bodyHtml}\n</body>\n` +
    "</html>\n"
  );
}

/**
 * Build a standalone .html Blob from selected pages.
 * Returns how many images could not be inlined.
 */
export async function buildHtmlBlob(
  pages: ExportPageInput[]
): Promise<{ blob: Blob; imagesFailed: number }> {
  const inlined = await inlineImagesAsDataUris(buildExportHtml(pages));
  const documentHtml = wrapExportHtmlDocument(inlined.html);
  return {
    blob: new Blob([documentHtml], { type: HTML_MIME }),
    imagesFailed: inlined.failed,
  };
}

/**
 * Build a .docx Blob from selected pages (lazy-loads html-to-docx).
 * Returns how many images could not be inlined.
 */
export async function buildDocxBlob(
  pages: ExportPageInput[]
): Promise<{ blob: Blob; imagesFailed: number }> {
  let html = buildExportHtml(pages);
  const inlined = await inlineImagesAsDataUris(html);
  html = inlined.html;

  const { default: HTMLtoDOCX } = await import("html-to-docx");
  const result = await HTMLtoDOCX(html, null, {
    title: "Virtual TAU",
    creator: "Virtual Support",
    lang: "he-IL",
    font: BODY_FONT,
    fontSize: BODY_FONT_HALF_POINTS,
    complexScriptFontSize: BODY_FONT_HALF_POINTS,
    // A4 with 1" margins, like the OneNote export (twips).
    pageSize: { width: 11906, height: 16838 },
    margins: { top: 1440, right: 1440, bottom: 1440, left: 1440, header: 708, footer: 708, gutter: 0 },
  });

  // Blob in the browser; Buffer/ArrayBuffer under Node (tests). JSZip reads all.
  const blob = await finalizeDocx(result as Blob | ArrayBuffer);

  return { blob, imagesFailed: inlined.failed };
}
