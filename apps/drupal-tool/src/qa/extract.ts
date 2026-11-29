/** Reads text blocks, links and inline styles from a page document. */

import type { ExtractedPage, Finding, PageLink, TextBlock } from "./types";

export const CONTENT_ROOT_SELECTORS = ["#block-system-main", "#main-content", "#content", "main", "body"];

const BLOCK_TAGS = new Set([
  "P", "LI", "H1", "H2", "H3", "H4", "H5", "H6", "TD", "TH", "BLOCKQUOTE",
  "FIGCAPTION", "DT", "DD", "CAPTION", "PRE",
]);
const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "IFRAME", "SELECT", "OPTION", "TEXTAREA"]);

/** Non-breaking space (built from its code so no invisible character sits in the source). */
const NBSP_RE = new RegExp(String.fromCharCode(160), "g");

/** Collapse all whitespace (JS `\s` includes non-breaking spaces), for comparisons. */
export function squash(s: string): string {
  return s.replace(/\s+/g, " ").trim();
}

/** A CSS path from `<html>` using `:nth-of-type`, stable across copies of the same markup. */
export function cssPath(el: Element): string {
  const parts: string[] = [];
  let node: Element | null = el;
  while (node && node.nodeType === 1 && node.tagName !== "HTML") {
    const tag = node.tagName.toLowerCase();
    const parent: Element | null = node.parentElement;
    if (!parent) {
      parts.unshift(tag);
      break;
    }
    const same = Array.from(parent.children).filter((c) => c.tagName === node!.tagName);
    parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(node) + 1})` : tag);
    node = parent;
  }
  return parts.join(" > ");
}

export function findContentRoot(doc: Document): { el: Element; selector: string } {
  for (const sel of CONTENT_ROOT_SELECTORS) {
    const el = doc.querySelector(sel);
    if (el && squash(el.textContent ?? "").length > 0) return { el, selector: sel };
  }
  return { el: doc.body ?? doc.documentElement, selector: "body" };
}

function isHidden(el: Element): boolean {
  let n: Element | null = el;
  while (n) {
    if (SKIP_TAGS.has(n.tagName)) return true;
    if (n.hasAttribute("hidden") || n.getAttribute("aria-hidden") === "true") return true;
    const style = (n.getAttribute("style") ?? "").replace(/\s/g, "").toLowerCase();
    if (style.includes("display:none") || style.includes("visibility:hidden")) return true;
    if (n.classList?.contains("element-invisible") || n.classList?.contains("visually-hidden")) return true;
    n = n.parentElement;
  }
  return false;
}

function hasBlockDescendant(el: Element): boolean {
  return Array.from(el.querySelectorAll("*")).some((c) => BLOCK_TAGS.has(c.tagName));
}

/** Text of an element where `<br>` counts as a space. */
function blockText(el: Element): string {
  const parts: string[] = [];
  const walk = (n: Node) => {
    if (n.nodeType === 3) parts.push(n.nodeValue ?? "");
    else if (n.nodeType === 1) {
      const e = n as Element;
      if (SKIP_TAGS.has(e.tagName)) return;
      if (e.tagName === "BR") {
        parts.push(" ");
        return;
      }
      e.childNodes.forEach(walk);
    }
  };
  walk(el);
  return parts.join("").replace(NBSP_RE, " ").replace(/[\t\r\n]+/g, " ").trim();
}

function resolveHref(href: string, base: string): string {
  try {
    return new URL(href.trim(), base).toString();
  } catch {
    return "";
  }
}

export function extractPage(doc: Document, baseUrl: string): ExtractedPage {
  const { el: root, selector: rootSelector } = findContentRoot(doc);

  const blocks: TextBlock[] = [];
  let b = 0;
  const candidates = Array.from(root.querySelectorAll("*")).filter(
    (el) => (BLOCK_TAGS.has(el.tagName) || el.tagName === "DIV") && !hasBlockDescendant(el),
  );
  for (const el of candidates) {
    if (isHidden(el)) continue;
    // A div only counts when it holds text directly (Drupal body text without <p>).
    if (el.tagName === "DIV" && el.querySelector("div")) continue;
    const text = blockText(el);
    if (!text) continue;
    b += 1;
    blocks.push({ id: `b${b}`, tag: el.tagName.toLowerCase(), text, selector: cssPath(el) });
  }

  const links: PageLink[] = [];
  let l = 0;
  for (const a of Array.from(root.querySelectorAll("a[href]"))) {
    if (isHidden(a)) continue;
    const href = a.getAttribute("href") ?? "";
    const block = a.closest(Array.from(BLOCK_TAGS).map((t) => t.toLowerCase()).join(",")) ?? a.parentElement;
    l += 1;
    links.push({
      id: `l${l}`,
      href,
      absolute: /^(mailto|tel|javascript):/i.test(href.trim()) ? href.trim() : resolveHref(href, baseUrl),
      text: squash(a.textContent ?? "") || squash(a.getAttribute("title") ?? "") || squash(a.querySelector("img")?.getAttribute("alt") ?? ""),
      target: a.getAttribute("target") ?? "",
      context: squash(block?.textContent ?? "").slice(0, 240),
      selector: cssPath(a),
    });
  }

  const styles = Array.from(root.querySelectorAll("[style]")).map((el) => ({
    selector: cssPath(el),
    style: el.getAttribute("style") ?? "",
  }));

  const h1El = doc.querySelector("h1");
  return {
    title: squash(doc.title ?? ""),
    h1: squash(h1El?.textContent ?? ""),
    rootSelector,
    blocks,
    links,
    styles,
  };
}

let seq = 0;
function fid(): string {
  seq += 1;
  return `struct-${seq}`;
}

export function structureFindings(doc: Document, page: ExtractedPage, requireH1: boolean): Finding[] {
  const out: Finding[] = [];
  const { el: root } = findContentRoot(doc);

  if (requireH1 && !page.h1) {
    out.push({
      id: fid(),
      section: "structure",
      severity: "warning",
      ruleId: "structure.h1",
      title: "לעמוד אין כותרת ראשית",
    });
  }

  const empty = Array.from(root.querySelectorAll("p")).filter(
    (p) => !isHidden(p) && squash(p.textContent ?? "") === "" && !p.querySelector("img,iframe,video,object,embed,a"),
  );
  if (empty.length > 0) {
    out.push({
      id: fid(),
      section: "structure",
      severity: "info",
      ruleId: "structure.empty",
      title: `${empty.length} פסקאות ריקות`,
      suggestion: "למחוק פסקאות ריקות ולהשתמש במרווחים של העיצוב.",
      selector: cssPath(empty[0]),
    });
  }

  for (const img of Array.from(root.querySelectorAll("img"))) {
    if (isHidden(img)) continue;
    const alt = img.getAttribute("alt");
    if (alt === null || alt.trim() === "") {
      const src = img.getAttribute("src") ?? "";
      out.push({
        id: fid(),
        section: "structure",
        severity: "warning",
        ruleId: "structure.image-alt",
        title: "תמונה בלי טקסט חלופי",
        evidence: decodeSafe(src.split("/").pop() ?? src),
        suggestion: "להוסיף alt שמתאר את התמונה.",
        selector: cssPath(img),
      });
    }
  }
  return out;
}

function decodeSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
