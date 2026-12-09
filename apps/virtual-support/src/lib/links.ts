/**
 * Split plain answer text into text and web-link segments, so URLs the model
 * copied from a page can be rendered as clickable links. Handles bare URLs and
 * Markdown links ("[text](url)"), which the model sometimes writes.
 */

export type LinkSegment =
  | { type: "text"; text: string }
  /** label: link text from a Markdown link; absent → show the URL itself. */
  | { type: "link"; url: string; label?: string };

// A URL inside Markdown parentheses: no spaces; one level of "(...)" allowed.
const MD_URL = String.raw`https?:\/\/[^\s()]+(?:\([^\s()]*\)[^\s()]*)*`;
// Group 1+2: Markdown link [label](url). Group 3: bare URL, which stops at
// whitespace, quotes, angle brackets and square brackets ("[1]").
const LINK_PATTERN = new RegExp(
  String.raw`\[([^\]\n]+)\]\((${MD_URL})\)|(https?:\/\/[^\s<>"'[\]]+)`,
  "g"
);
// Sentence punctuation that usually follows a URL rather than belonging to it.
const TRAILING = /[.,;:!?…]+$/;

/** Drop trailing punctuation, and a closing ")" that has no "(" in the URL. */
function trimUrl(raw: string): string {
  let url = raw.replace(TRAILING, "");
  while (url.endsWith(")") && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)) {
    url = url.slice(0, -1).replace(TRAILING, "");
  }
  return url;
}

/** URL as people read it: percent-encoded Hebrew decoded. Falls back to the raw URL. */
export function displayUrl(url: string): string {
  try {
    return decodeURI(url);
  } catch {
    return url;
  }
}

/**
 * Short label for a link with no text of its own: the site name without
 * "www." (e.g. "tau.ac.il"). The full address stays on hover.
 */
export function hostLabel(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./i, "");
    return host || displayUrl(url);
  } catch {
    return displayUrl(url);
  }
}

export function splitLinks(text: string): LinkSegment[] {
  const segments: LinkSegment[] = [];
  const pushText = (t: string) => {
    if (!t) return;
    const last = segments[segments.length - 1];
    if (last?.type === "text") last.text += t;
    else segments.push({ type: "text", text: t });
  };

  let cursor = 0;
  for (const match of text.matchAll(LINK_PATTERN)) {
    const start = match.index ?? 0;
    const [whole, mdLabel, mdUrl, bare] = match;

    if (mdUrl) {
      pushText(text.slice(cursor, start));
      const label = mdLabel!.trim();
      // "[url](url)" → just the link; "[text](url)" → the text, linked.
      const isUrlLabel = label === mdUrl || /^https?:\/\//i.test(label);
      segments.push(isUrlLabel ? { type: "link", url: mdUrl } : { type: "link", url: mdUrl, label });
      cursor = start + whole.length;
      continue;
    }

    const url = trimUrl(bare!);
    if (url.length <= "https://".length) continue;
    pushText(text.slice(cursor, start));
    segments.push({ type: "link", url });
    cursor = start + url.length;
  }
  pushText(text.slice(cursor));
  return segments;
}
