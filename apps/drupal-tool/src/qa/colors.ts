/** Colour checks: parsing, contrast, inline style scan and computed colour scan. */

import { DEFAULT_CHECKLIST, type ColorRole, type QaChecklist } from "./checklist";
import { cssPath, findContentRoot, squash } from "./extract";
import type { Finding } from "./types";

export type Rgba = { r: number; g: number; b: number; a: number };

const NAMED: Record<string, string> = {
  black: "#000000", white: "#ffffff", red: "#ff0000", blue: "#0000ff", green: "#008000",
  gray: "#808080", grey: "#808080", navy: "#000080", orange: "#ffa500", purple: "#800080",
  yellow: "#ffff00", silver: "#c0c0c0", maroon: "#800000", teal: "#008080",
};

/** Parses `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()` and a few names. */
export function parseColor(value: string): Rgba | null {
  const v = value.trim().toLowerCase();
  if (v === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  if (NAMED[v]) return parseColor(NAMED[v]);
  let m = /^#([0-9a-f]{3})$/.exec(v);
  if (m) {
    const [r, g, b] = m[1].split("").map((c) => parseInt(c + c, 16));
    return { r, g, b, a: 1 };
  }
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(v);
  if (m) {
    return {
      r: parseInt(m[1].slice(0, 2), 16),
      g: parseInt(m[1].slice(2, 4), 16),
      b: parseInt(m[1].slice(4, 6), 16),
      a: m[2] ? parseInt(m[2], 16) / 255 : 1,
    };
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(v);
  if (m) {
    let a = 1;
    if (m[4] !== undefined) a = m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return { r: +m[1], g: +m[2], b: +m[3], a };
  }
  return null;
}

export function toHex(c: Rgba): string {
  const h = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, "0");
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`;
}

export function colorDistance(a: Rgba, b: Rgba): number {
  return Math.sqrt((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2);
}

function luminance(c: Rgba): number {
  const ch = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
}

export function contrastRatio(fg: Rgba, bg: Rgba): number {
  const a = luminance(fg);
  const b = luminance(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Blend a semi-transparent colour over a background. */
export function over(fg: Rgba, bg: Rgba): Rgba {
  const a = fg.a;
  return { r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a), a: 1 };
}

export function isAllowed(color: Rgba, allowed: string[], tolerance: number): boolean {
  return allowed.some((hex) => {
    const p = parseColor(hex);
    return p ? colorDistance(color, p) <= tolerance : false;
  });
}

let seq = 0;
function fid(): string {
  seq += 1;
  return `color-${seq}`;
}

const COLOR_PROPS = ["color", "background-color", "background", "border-color"];

/** Broken or empty colour values in hand-set `style` attributes (e.g. `color:#`). */
export function inlineStyleFindings(styles: { selector: string; style: string }[]): Finding[] {
  const out: Finding[] = [];
  for (const { selector, style } of styles) {
    for (const decl of style.split(";")) {
      const i = decl.indexOf(":");
      if (i < 0) continue;
      const prop = decl.slice(0, i).trim().toLowerCase();
      const value = decl.slice(i + 1).trim();
      if (!COLOR_PROPS.includes(prop)) continue;
      if (prop === "background" && !value.startsWith("#") && value !== "") continue;
      const broken = value === "" || value === "#" || (value.startsWith("#") && !/^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})(\s*!important)?$/i.test(value));
      if (broken) {
        out.push({
          id: fid(),
          section: "colors",
          severity: "error",
          ruleId: "colors.inline-broken",
          title: "הגדרת צבע שבורה",
          evidence: style.trim(),
          suggestion: `למחוק את "${decl.trim()}" או לתת לו ערך תקין.`,
          selector,
        });
      }
    }
  }
  return out;
}

export type TextColorSample = {
  role: ColorRole;
  color: Rgba;
  background: Rgba;
  selector: string;
  text: string;
};

const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };

function roleOf(el: Element, win: Window): ColorRole {
  const heading = el.closest("h1,h2,h3,h4,h5,h6");
  const link = el.closest("a,button");
  if (link) {
    const bg = parseColor(win.getComputedStyle(link).backgroundColor);
    const cls = (link.getAttribute("class") ?? "").toLowerCase();
    if ((bg && bg.a > 0.5) || /\b(btn|button)\b/.test(cls) || link.tagName === "BUTTON") return "button";
    return "link";
  }
  if (heading) return "heading";
  return "body";
}

function backgroundOf(el: Element, win: Window): Rgba {
  let n: Element | null = el;
  const layers: Rgba[] = [];
  while (n) {
    const bg = parseColor(win.getComputedStyle(n).backgroundColor);
    if (bg && bg.a > 0) {
      layers.push(bg);
      if (bg.a >= 1) break;
    }
    n = n.parentElement;
  }
  let result = WHITE;
  for (let i = layers.length - 1; i >= 0; i--) result = over(layers[i], result);
  return result;
}

/** Computed colour of every visible text run in the content root (needs a rendered document). */
export function sampleTextColors(doc: Document): TextColorSample[] {
  const win = doc.defaultView;
  if (!win) return [];
  const { el: root } = findContentRoot(doc);
  const samples: TextColorSample[] = [];
  const seen = new Set<Element>();
  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  let node = walker.nextNode();
  while (node) {
    const parent = node.parentElement;
    const text = squash(node.nodeValue ?? "");
    if (parent && text && !seen.has(parent)) {
      seen.add(parent);
      const cs = win.getComputedStyle(parent);
      const rect = parent.getBoundingClientRect();
      const visible =
        cs.display !== "none" &&
        cs.visibility !== "hidden" &&
        parseFloat(cs.opacity || "1") > 0.05 &&
        rect.width > 0 &&
        rect.height > 0 &&
        !parent.closest("script,style,noscript,.element-invisible,.visually-hidden");
      const color = parseColor(cs.color);
      if (visible && color) {
        const background = backgroundOf(parent, win);
        samples.push({
          role: roleOf(parent, win),
          color: color.a < 1 ? over(color, background) : color,
          background,
          selector: cssPath(parent),
          text: text.slice(0, 80),
        });
      }
    }
    node = walker.nextNode();
  }
  return samples;
}

const ROLE_LABEL: Record<ColorRole, string> = {
  body: "טקסט רגיל",
  heading: "כותרת",
  link: "קישור",
  button: "כפתור",
};

/** One finding per (role, colour) that is not allowed, plus contrast problems. */
export function colorFindings(
  samples: TextColorSample[],
  checklist: QaChecklist = DEFAULT_CHECKLIST,
): Finding[] {
  const out: Finding[] = [];
  const groups = new Map<string, TextColorSample[]>();
  for (const s of samples) {
    if (s.role === "button") continue; // buttons are judged by contrast only
    const allowed = checklist.colors[s.role];
    if (isAllowed(s.color, allowed, checklist.colors.tolerance)) continue;
    const key = `${s.role}|${toHex(s.color)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(s);
  }
  for (const [key, list] of groups) {
    const [role, hex] = key.split("|") as [ColorRole, string];
    const first = list[0];
    out.push({
      id: fid(),
      section: "colors",
      severity: role === "body" ? "error" : "warning",
      ruleId: `colors.${role}`,
      title: `${ROLE_LABEL[role]} בצבע ${hex}`,
      evidence: list.length > 1 ? `"${first.text}" ועוד ${list.length - 1} מקומות` : `"${first.text}"`,
      suggestion: `צבע מותר: ${checklist.colors[role].join(", ")}`,
      selector: first.selector,
    });
  }

  const lowContrast = new Map<string, TextColorSample[]>();
  for (const s of samples) {
    const ratio = contrastRatio(s.color, s.background);
    if (ratio >= checklist.colors.minContrast) continue;
    const key = `${toHex(s.color)}|${toHex(s.background)}`;
    if (!lowContrast.has(key)) lowContrast.set(key, []);
    lowContrast.get(key)!.push(s);
  }
  for (const [key, list] of lowContrast) {
    const [fg, bg] = key.split("|");
    const first = list[0];
    out.push({
      id: fid(),
      section: "colors",
      severity: "warning",
      ruleId: "colors.contrast",
      title: `ניגודיות נמוכה (${contrastRatio(first.color, first.background).toFixed(1)}:1)`,
      evidence: `${fg} על ${bg}: "${first.text}"${list.length > 1 ? ` ועוד ${list.length - 1}` : ""}`,
      suggestion: `נדרש ${checklist.colors.minContrast}:1 לפחות.`,
      selector: first.selector,
    });
  }
  return out;
}
