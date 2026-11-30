/**
 * Builds a safe copy of a fetched page for the preview frame and the colour
 * check: no scripts, no event handlers, no embeds, every address absolute.
 *
 * Addresses are rewritten instead of adding `<base>`, because the hub's
 * Content-Security-Policy (`base-uri 'self'`) is inherited by `srcdoc` frames.
 */

import { SECTION_COLORS } from "./checklist";
import type { SectionId } from "./types";

export const HIGHLIGHT_CLASS = "qa-highlight";
/** Extra ring on the last finding the user clicked in the report. */
export const HIGHLIGHT_FOCUS_CLASS = "qa-highlight-focus";

export function highlightClassForSection(section: SectionId): string {
  return `${HIGHLIGHT_CLASS} ${HIGHLIGHT_CLASS}-${section}`;
}

export const HIGHLIGHT_SECTION_CLASSES = (Object.keys(SECTION_COLORS) as SectionId[]).map(
  (id) => `${HIGHLIGHT_CLASS}-${id}`,
);

const REMOVE = [
  "script", "noscript", "iframe", "frame", "frameset", "object", "embed", "applet",
  "meta[http-equiv]", "base", "link[rel~='preload']", "link[rel~='prefetch']", "link[rel~='modulepreload']",
];

/** Link targets (`a[href]`) stay as written so the link checks see the original address. */
const URL_ATTRS: [string, string][] = [
  ["link", "href"],
  ["img", "src"],
  ["source", "src"],
  ["video", "src"],
  ["video", "poster"],
  ["audio", "src"],
  ["input", "src"],
];

function abs(value: string, base: string): string {
  const v = value.trim();
  if (!v || v.startsWith("#") || /^(data|mailto|tel):/i.test(v)) return value;
  try {
    return new URL(v, base).toString();
  } catch {
    return value;
  }
}

function absCss(css: string, base: string): string {
  return css
    .replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (_m, q: string, u: string) => `url(${q}${abs(u, base)}${q})`)
    .replace(/@import\s+(['"])([^'"]+)\1/gi, (_m, q: string, u: string) => `@import ${q}${abs(u, base)}${q}`);
}

export function sanitizeDocument(doc: Document, baseUrl: string): Document {
  for (const sel of REMOVE) {
    Array.from(doc.querySelectorAll(sel)).forEach((el) => el.remove());
  }
  // Comments, including old IE conditional comments that hold script tags.
  const comments: Node[] = [];
  const walker = doc.createTreeWalker(doc.documentElement, 128 /* NodeFilter.SHOW_COMMENT */);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) comments.push(n);
  comments.forEach((c) => c.parentNode?.removeChild(c));

  for (const el of Array.from(doc.querySelectorAll("*"))) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      if (name.startsWith("on") || name === "formaction" || name === "srcdoc") {
        el.removeAttribute(attr.name);
      } else if ((name === "src" || name === "action") && /^\s*javascript:/i.test(attr.value)) {
        el.setAttribute(attr.name, "#");
      }
    }
    if (el.hasAttribute("style")) el.setAttribute("style", absCss(el.getAttribute("style") ?? "", baseUrl));
  }

  for (const [tag, attr] of URL_ATTRS) {
    doc.querySelectorAll(`${tag}[${attr}]`).forEach((el) => {
      el.setAttribute(attr, abs(el.getAttribute(attr) ?? "", baseUrl));
    });
  }
  doc.querySelectorAll("img[srcset],source[srcset]").forEach((el) => {
    const set = (el.getAttribute("srcset") ?? "")
      .split(",")
      .map((part) => {
        const [u, ...rest] = part.trim().split(/\s+/);
        return [abs(u, baseUrl), ...rest].join(" ");
      })
      .join(", ");
    el.setAttribute("srcset", set);
  });
  doc.querySelectorAll("form").forEach((f) => f.removeAttribute("action"));
  doc.querySelectorAll("style").forEach((s) => {
    s.textContent = absCss(s.textContent ?? "", baseUrl);
  });

  const sectionCss = (Object.entries(SECTION_COLORS) as [SectionId, (typeof SECTION_COLORS)[SectionId]][])
    .map(
      ([id, c]) =>
        `.${HIGHLIGHT_CLASS}-${id} { outline: 3px solid ${c.hex} !important; outline-offset: 2px !important; background-color: ${c.soft} !important; scroll-margin: 120px; }
         .${HIGHLIGHT_CLASS}-${id}.${HIGHLIGHT_FOCUS_CLASS} { outline-width: 5px !important; outline-offset: 3px !important; box-shadow: 0 0 0 4px ${c.soft}, 0 0 16px ${c.hex}88 !important; }`,
    )
    .join("\n");

  const style = doc.createElement("style");
  style.textContent = `
    a, button, input, select, textarea, label { pointer-events: none !important; }
    .${HIGHLIGHT_CLASS} { scroll-margin: 120px; }
    .${HIGHLIGHT_FOCUS_CLASS} { z-index: 2; position: relative; }
    ${sectionCss}
  `;
  (doc.head ?? doc.documentElement).appendChild(style);
  return doc;
}

export function parseHtml(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

export function sanitizeHtml(html: string, baseUrl: string): string {
  const doc = sanitizeDocument(parseHtml(html), baseUrl);
  return "<!doctype html>\n" + doc.documentElement.outerHTML;
}
