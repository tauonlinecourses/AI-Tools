/**
 * Page spec comparison: the content team's implementation document (Word)
 * against the live page. Paragraph-level text comparison and link comparison
 * run here; plain-language requirements go to the AI (`spec-compare`).
 */

import { squash } from "./extract";
import type { Finding, PageLink, SpecRequirement, TextBlock } from "./types";

export type SpecDocument = {
  fileName: string;
  /** Full plain text, for the AI requirement check. */
  text: string;
  paragraphs: { tag: string; text: string }[];
  links: { text: string; href: string }[];
};

/** Reads a .docx file into paragraphs and links (mammoth, loaded on demand). */
export async function readSpecFile(file: File): Promise<SpecDocument> {
  if (!/\.docx$/i.test(file.name)) {
    throw new Error("אפשר להעלות כרגע רק קובץ Word (.docx).");
  }
  const mammoth = await import("mammoth");
  const arrayBuffer = await file.arrayBuffer();
  const { value: html } = await mammoth.convertToHtml({ arrayBuffer });
  return parseSpecHtml(html, file.name);
}

export function parseSpecHtml(html: string, fileName: string): SpecDocument {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html");
  const paragraphs = Array.from(doc.querySelectorAll("p,li,h1,h2,h3,h4,h5,h6,td,th"))
    .filter((el) => !el.querySelector("p,li,td,th"))
    .map((el) => ({ tag: el.tagName.toLowerCase(), text: squash(el.textContent ?? "") }))
    .filter((p) => p.text.length > 0);
  const links = Array.from(doc.querySelectorAll("a[href]"))
    .map((a) => ({ text: squash(a.textContent ?? ""), href: (a.getAttribute("href") ?? "").trim() }))
    .filter((l) => l.href && !l.href.startsWith("#"));
  return { fileName, text: paragraphs.map((p) => p.text).join("\n"), paragraphs, links };
}

/** Text normalised for comparison: no niqqud, one quote style, no punctuation noise. */
export function normalizeForCompare(s: string): string {
  return s
    .replace(/[֑-ׇ]/g, "")
    .replace(/[״“”„]/g, '"')
    .replace(/[׳‘’`]/g, "'")
    .replace(/[–—‐-]/g, "-")
    .replace(/[\s]+/g, " ")
    .replace(/\s*([.,;:!?])\s*/g, "$1 ")
    .trim()
    .toLowerCase();
}

function words(s: string): string[] {
  return normalizeForCompare(s)
    .replace(/[.,;:!?()[\]"']/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** Dice similarity over word multisets (0 to 1). */
export function similarity(a: string, b: string): number {
  const wa = words(a);
  const wb = words(b);
  if (wa.length === 0 && wb.length === 0) return 1;
  if (wa.length === 0 || wb.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const w of wa) counts.set(w, (counts.get(w) ?? 0) + 1);
  let common = 0;
  for (const w of wb) {
    const c = counts.get(w) ?? 0;
    if (c > 0) {
      common += 1;
      counts.set(w, c - 1);
    }
  }
  return (2 * common) / (wa.length + wb.length);
}

/** Words removed from `a` and added in `b` (LCS over words). */
export function wordDiff(a: string, b: string): { removed: string[]; added: string[] } {
  const x = squash(a).split(" ");
  const y = squash(b).split(" ");
  const nx = x.map((w) => normalizeForCompare(w));
  const ny = y.map((w) => normalizeForCompare(w));
  const dp: number[][] = Array.from({ length: x.length + 1 }, () => new Array(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) {
      dp[i][j] = nx[i] === ny[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const removed: string[] = [];
  const added: string[] = [];
  let i = 0;
  let j = 0;
  while (i < x.length && j < y.length) {
    if (nx[i] === ny[j]) {
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) removed.push(x[i++]);
    else added.push(y[j++]);
  }
  while (i < x.length) removed.push(x[i++]);
  while (j < y.length) added.push(y[j++]);
  return { removed, added };
}

let seq = 0;
function fid(): string {
  seq += 1;
  return `spec-${seq}`;
}

function shorten(s: string, n = 140): string {
  return s.length > n ? s.slice(0, n) + "…" : s;
}

function normHref(h: string, base: string): string {
  try {
    const u = new URL(h, base);
    u.hash = "";
    let s = decodeURIComponent(u.toString());
    s = s.replace(/^http:/, "https:").replace(/\/\/www\./, "//").replace(/\/$/, "");
    return s.toLowerCase();
  } catch {
    return h.trim().toLowerCase();
  }
}

export function compareSpec(
  spec: SpecDocument,
  blocks: TextBlock[],
  links: PageLink[],
  pageUrl: string,
): Finding[] {
  const out: Finding[] = [];
  const pageAll = normalizeForCompare(blocks.map((b) => b.text).join(" "));
  const used = new Set<string>();

  for (const p of spec.paragraphs) {
    const norm = normalizeForCompare(p.text);
    if (norm.length < 3) continue;
    if (pageAll.includes(norm)) {
      const exact = blocks.find((b) => normalizeForCompare(b.text).includes(norm));
      if (exact) used.add(exact.id);
      continue;
    }
    let best: TextBlock | null = null;
    let bestScore = 0;
    for (const b of blocks) {
      const s = similarity(p.text, b.text);
      if (s > bestScore) {
        bestScore = s;
        best = b;
      }
    }
    if (best && bestScore >= 0.6) {
      used.add(best.id);
      const { removed, added } = wordDiff(p.text, best.text);
      out.push({
        id: fid(),
        section: "spec",
        severity: "warning",
        ruleId: "spec.changed",
        title: "הנוסח בעמוד שונה מהמסמך",
        evidence: `במסמך: ${shorten(p.text)}`,
        suggestion: `בעמוד: ${shorten(best.text)}`,
        detail: [
          removed.length ? `חסר בעמוד: ${removed.slice(0, 12).join(" ")}` : "",
          added.length ? `נוסף בעמוד: ${added.slice(0, 12).join(" ")}` : "",
        ]
          .filter(Boolean)
          .join(" · "),
        selector: best.selector,
      });
    } else {
      out.push({
        id: fid(),
        section: "spec",
        severity: "error",
        ruleId: "spec.missing",
        title: p.tag.startsWith("h") ? "כותרת מהמסמך חסרה בעמוד" : "פסקה מהמסמך חסרה בעמוד",
        evidence: shorten(p.text, 220),
      });
    }
  }

  // Page text that the spec does not have (only meaningful blocks).
  const extras = blocks.filter((b) => {
    if (used.has(b.id) || b.text.length < 25) return false;
    const norm = normalizeForCompare(b.text);
    if (normalizeForCompare(spec.text).includes(norm)) return false;
    return !spec.paragraphs.some((p) => similarity(p.text, b.text) >= 0.4);
  });
  for (const b of extras.slice(0, 15)) {
    out.push({
      id: fid(),
      section: "spec",
      severity: "info",
      ruleId: "spec.extra",
      title: "תוכן בעמוד שלא מופיע במסמך",
      evidence: shorten(b.text),
      selector: b.selector,
    });
  }
  if (extras.length > 15) {
    out.push({
      id: fid(),
      section: "spec",
      severity: "info",
      ruleId: "spec.extra",
      title: `ועוד ${extras.length - 15} פסקאות בעמוד שלא מופיעות במסמך`,
    });
  }

  // Links.
  for (const sl of spec.links) {
    if (/^mailto:/i.test(sl.href) && links.some((l) => l.href.toLowerCase().includes(sl.href.slice(7).toLowerCase()))) continue;
    const target = normHref(sl.href, pageUrl);
    const sameText = sl.text ? links.filter((l) => normalizeForCompare(l.text) === normalizeForCompare(sl.text)) : [];
    const sameHref = links.find((l) => normHref(l.href, pageUrl) === target);
    if (sameHref) continue;
    if (sameText.length > 0) {
      out.push({
        id: fid(),
        section: "spec",
        severity: "error",
        ruleId: "spec.link",
        title: "קישור מוביל לכתובת אחרת מהמסמך",
        evidence: `"${sl.text}": בעמוד ${sameText[0].href}`,
        suggestion: sl.href,
        selector: sameText[0].selector,
      });
    } else {
      out.push({
        id: fid(),
        section: "spec",
        severity: "error",
        ruleId: "spec.link",
        title: "קישור מהמסמך חסר בעמוד",
        evidence: `"${sl.text || sl.href}" → ${sl.href}`,
      });
    }
  }
  return out;
}

export function requirementFindings(reqs: SpecRequirement[]): Finding[] {
  return reqs
    .filter((r) => r && typeof r.quote === "string" && r.status !== "met")
    .map((r) => ({
      id: fid(),
      section: "spec" as const,
      severity: r.status === "not_met" ? ("warning" as const) : ("info" as const),
      ruleId: "spec.requirement",
      title: r.status === "not_met" ? "דרישה מהמסמך לא מתקיימת" : "לא ברור אם הדרישה מתקיימת",
      evidence: r.quote,
      detail: r.evidence,
      lowConfidence: r.status === "unclear",
    }));
}

/** Page outline sent to the AI with the spec. */
export function pageOutline(
  title: string,
  blocks: TextBlock[],
  links: PageLink[],
  images: string[],
): Record<string, unknown> {
  return {
    title,
    headings: blocks.filter((b) => /^h[1-6]$/.test(b.tag)).map((b) => `${b.tag}: ${b.text}`).slice(0, 60),
    blocks: blocks.map((b) => b.text.slice(0, 300)).slice(0, 80),
    links: links.map((l) => ({ text: l.text.slice(0, 120), href: l.href.slice(0, 300) })).slice(0, 80),
    images: images.slice(0, 30),
  };
}
