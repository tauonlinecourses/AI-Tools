/**
 * Web links in Ask answers (pure, unit-tested).
 *
 * The model copies link addresses from the pages exactly, as plain text (the
 * prompt forbids Markdown so it does not mistype them). Here the server turns
 * each address into a Markdown link "[text](url)" using the link's text on the
 * page, so the chat shows "מדריך התחברות" as a hyperlink instead of the URL.
 * The label always comes from the page, never from the model.
 */

import { htmlToPlainText } from "./docPlainText.js";

/** Same URL shape the browser's Markdown link parser accepts (src/lib/links.ts). */
const MD_SAFE_URL = /^https?:\/\/[^\s()]+(?:\([^\s()]*\)[^\s()]*)*$/;
/** Bare URL in text; stops at whitespace, quotes, angle and square brackets. */
const BARE_URL = /https?:\/\/[^\s<>"'[\]]+/g;
const TRAILING = /[.,;:!?…]+$/;
/** An existing Markdown link, left untouched. */
const MD_LINK = /\[[^\]\n]+\]\(https?:\/\/[^\s()]+(?:\([^\s()]*\)[^\s()]*)*\)/g;

function decodeEntities(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** Comparison key: percent-encoding and a trailing slash do not matter. */
function urlKey(url: string): string {
  let decoded = url;
  try {
    decoded = decodeURI(url);
  } catch {
    // keep as written
  }
  return decoded.replace(/\/+$/, "");
}

/** Drop sentence punctuation, and a ")" with no "(" in the URL. */
function trimUrl(raw: string): string {
  let url = raw.replace(TRAILING, "");
  while (
    url.endsWith(")") &&
    (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)
  ) {
    url = url.slice(0, -1).replace(TRAILING, "");
  }
  return url;
}

/** A label that cannot break Markdown or look like a citation "[1]". */
function cleanLabel(text: string): string | null {
  const label = text.replace(/[[\]]/g, "").replace(/\s+/g, " ").trim();
  if (!label || /^\d+$/.test(label) || /^https?:\/\//i.test(label)) return null;
  return label.slice(0, 120);
}

/**
 * Link text per address, from the pages' HTML (first page in rank order wins).
 * Only http(s) links with real text; "text" that is the URL itself is skipped.
 */
export function collectLinkLabels(bodies: string[]): Map<string, string> {
  const labels = new Map<string, string>();
  const anchor = /<a\b[^>]*?\bhref\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi;
  for (const body of bodies) {
    for (const m of body.matchAll(anchor)) {
      const href = decodeEntities(m[2]!.trim());
      if (!/^https?:\/\//i.test(href)) continue;
      const label = cleanLabel(htmlToPlainText(m[3]!));
      const key = urlKey(href);
      if (label && !labels.has(key)) labels.set(key, label);
    }
  }
  return labels;
}

/**
 * Turn addresses the page has link text for into "[text](url)":
 *   "text (url)" → [text](url)        (the page's own "text (url)" form)
 *   "(url)"      → [label](url)
 *   "url"        → [label](url)
 * Addresses with no link text on the pages stay as they are.
 */
export function labelAnswerLinks(answer: string, labels: Map<string, string>): string {
  if (labels.size === 0) return answer;

  // Protect Markdown links the model may already have written.
  const kept: string[] = [];
  const masked = answer.replace(MD_LINK, (m) => {
    kept.push(m);
    return `\u0000${kept.length - 1}\u0000`;
  });

  let out = "";
  let cursor = 0;
  for (const match of masked.matchAll(BARE_URL)) {
    const start = match.index ?? 0;
    const url = trimUrl(match[0]);
    const label = labels.get(urlKey(url));
    if (!label || !MD_SAFE_URL.test(url)) continue;

    let before = masked.slice(cursor, start);
    let end = start + url.length;
    const link = `[${label}](${url})`;
    if (before.endsWith("(") && masked[end] === ")") {
      // Wrapped in parentheses: drop them, and a copy of the label before them.
      before = before.slice(0, -1);
      end += 1;
      const withLabel = new RegExp(`${escapeRegExp(label)}\\s*$`);
      before = withLabel.test(before)
        ? before.replace(withLabel, "")
        : before.replace(/\s*$/, " ");
    }
    out += before + link;
    cursor = end;
  }
  out += masked.slice(cursor);
  return out.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => kept[Number(i)]!);
}

/** Back to the page's "text (url)" form, for chat history sent to the model. */
export function unlabelAnswerLinks(text: string): string {
  return text.replace(
    /\[([^\]\n]+)\]\((https?:\/\/[^\s()]+(?:\([^\s()]*\)[^\s()]*)*)\)/g,
    (_m, label: string, url: string) => `${label} (${url})`
  );
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
