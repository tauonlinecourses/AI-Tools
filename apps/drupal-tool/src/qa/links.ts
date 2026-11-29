/** Link rules: the instant ones (no network) and turning server results into findings. */

import { DEFAULT_CHECKLIST, type QaChecklist } from "./checklist";
import { isInternalUrl } from "./url";
import type { Finding, LinkCheckResult, LinkVerdict, PageLink } from "./types";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type LinkKind = "web" | "mailto" | "tel" | "anchor" | "other";

export function linkKind(href: string): LinkKind {
  const h = href.trim().toLowerCase();
  if (h.startsWith("mailto:")) return "mailto";
  if (h.startsWith("tel:")) return "tel";
  if (h.startsWith("#")) return "anchor";
  if (/^https?:\/\//.test(h) || h.startsWith("/") || !/^[a-z][a-z0-9+.-]*:/.test(h)) return "web";
  return "other";
}

function fileExtension(absolute: string): string {
  try {
    const path = decodeURIComponent(new URL(absolute).pathname);
    const m = /\.([a-z0-9]{2,5})$/i.exec(path);
    return m ? m[1].toLowerCase() : "";
  } catch {
    return "";
  }
}

let seq = 0;
function fid(prefix: string): string {
  seq += 1;
  return `${prefix}-${seq}`;
}

/** Links worth a network check (web links, deduplicated by absolute address). */
export function linksToCheck(links: PageLink[]): PageLink[] {
  const seen = new Set<string>();
  const out: PageLink[] = [];
  for (const l of links) {
    if (linkKind(l.href) !== "web" || !l.absolute) continue;
    if (!/^https?:\/\//i.test(l.absolute)) continue;
    if (/^https?:\/\/mailto:/i.test(l.absolute)) continue;
    const key = l.absolute.split("#")[0];
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(l);
  }
  return out;
}

/** Rules that need no request. */
export function offlineLinkFindings(
  links: PageLink[],
  checklist: QaChecklist = DEFAULT_CHECKLIST,
): Finding[] {
  const out: Finding[] = [];
  const add = (l: PageLink, f: Omit<Finding, "id" | "section" | "selector">) =>
    out.push({ id: fid("link"), section: "links", selector: l.selector, ...f });

  for (const l of links) {
    const href = l.href.trim();
    const lower = href.toLowerCase();
    const label = l.text || "(קישור בלי טקסט)";

    if (/^https?:\/\/mailto:/i.test(href)) {
      add(l, {
        severity: "error",
        ruleId: "links.malformed",
        title: "קישור מייל שבור",
        evidence: href,
        suggestion: href.replace(/^https?:\/\//i, ""),
        detail: `הקישור "${label}" מתחיל ב-http:// לפני mailto, ולכן לא יפתח מייל.`,
      });
      continue;
    }
    if (href === "" || href === "#") {
      add(l, {
        severity: "error",
        ruleId: "links.malformed",
        title: "קישור ריק",
        evidence: `"${label}" → ${href || "(ריק)"}`,
        suggestion: "להוסיף כתובת או להסיר את הקישור.",
      });
      continue;
    }
    if (lower.startsWith("javascript:")) {
      add(l, {
        severity: "error",
        ruleId: "links.malformed",
        title: "קישור javascript",
        evidence: href,
        suggestion: "להחליף בכתובת רגילה.",
      });
      continue;
    }

    const kind = linkKind(href);
    if (kind === "mailto") {
      const addr = decodeURIComponent(href.slice(7).split("?")[0]).trim();
      if (!EMAIL_RE.test(addr)) {
        add(l, {
          severity: "error",
          ruleId: "links.malformed",
          title: "כתובת מייל לא תקינה",
          evidence: href,
          suggestion: "לבדוק את כתובת המייל.",
        });
      }
      continue;
    }
    if (kind !== "web") continue;

    if (!l.absolute) {
      add(l, {
        severity: "error",
        ruleId: "links.malformed",
        title: "כתובת קישור לא תקינה",
        evidence: href,
      });
      continue;
    }

    let url: URL | null = null;
    try {
      url = new URL(l.absolute);
    } catch {
      url = null;
    }
    if (!url) continue;

    if (/\s/.test(href)) {
      add(l, {
        severity: "info",
        ruleId: "links.encoding",
        title: "רווח בכתובת הקישור",
        evidence: href,
        suggestion: href.replace(/ /g, "%20"),
      });
    }

    if (url.protocol === "http:" && checklist.links.requireHttps) {
      add(l, {
        severity: "warning",
        ruleId: "links.https",
        title: "קישור לא מאובטח (http)",
        evidence: href,
        suggestion: href.replace(/^http:/i, "https:"),
      });
    }

    if (isInternalUrl(l.absolute) && /\/(node\/\d+\/(edit|delete)|user\/(login|logout|register)|admin(\/|$))/i.test(url.pathname)) {
      add(l, {
        severity: "error",
        ruleId: "links.admin",
        title: "קישור לעמוד ניהול של דרופל",
        evidence: href,
        suggestion: "לקשר לעמוד הציבורי.",
      });
    }

    const host = url.hostname.toLowerCase();
    if (checklist.links.blockedHosts.some((b) => host === b || host.endsWith("." + b))) {
      add(l, {
        severity: "warning",
        ruleId: "links.blocked-host",
        title: "קישור לאתר ישן",
        evidence: href,
      });
    }

    const ext = fileExtension(l.absolute);
    if (
      checklist.links.filesOpenInNewTab &&
      ext &&
      checklist.links.fileExtensions.includes(ext) &&
      l.target !== "_blank"
    ) {
      add(l, {
        severity: "info",
        ruleId: "links.file-new-tab",
        title: "קובץ שלא נפתח בלשונית חדשה",
        evidence: `"${label}" → ${ext.toUpperCase()}`,
        suggestion: 'להוסיף target="_blank".',
      });
    }
  }

  // Same text, different targets.
  const byText = new Map<string, Set<string>>();
  const firstByText = new Map<string, PageLink>();
  for (const l of links) {
    const t = l.text.trim();
    if (!t || linkKind(l.href) !== "web" || !l.absolute) continue;
    if (!byText.has(t)) {
      byText.set(t, new Set());
      firstByText.set(t, l);
    }
    byText.get(t)!.add(l.absolute.split("#")[0].replace(/\/$/, ""));
  }
  for (const [text, targets] of byText) {
    if (targets.size > 1) {
      const l = firstByText.get(text)!;
      out.push({
        id: fid("link"),
        section: "links",
        severity: "info",
        ruleId: "links.inconsistent",
        title: "אותו טקסט קישור מוביל לכתובות שונות",
        evidence: `"${text}": ${[...targets].join(" , ")}`,
        selector: l.selector,
      });
    }
  }

  return out;
}

/** Findings from the server's network check. */
export function networkLinkFindings(
  checked: PageLink[],
  results: LinkCheckResult[],
): Finding[] {
  const out: Finding[] = [];
  const byHref = new Map(results.map((r) => [r.href, r]));
  for (const l of checked) {
    const r = byHref.get(l.absolute);
    if (!r) continue;
    const label = l.text || "(קישור בלי טקסט)";
    const base = { section: "links" as const, selector: l.selector };

    if (r.error) {
      out.push({
        id: fid("link"),
        ...base,
        severity: r.error === "blocked" ? "info" : "error",
        ruleId: "links.broken",
        title: r.error === "timeout" ? "הקישור לא נפתח (פג הזמן)" : r.error === "blocked" ? "הקישור לא נבדק" : "הקישור לא נפתח",
        evidence: `"${label}" → ${l.absolute}`,
        detail: r.error === "blocked" ? "כתובת שהכלי לא בודק (רשת פנימית או פרוטוקול לא נתמך)." : r.error,
      });
      continue;
    }
    if (r.status >= 400) {
      // Many sites refuse bots with 403/429; those are warnings, not proof of a broken link.
      const soft = r.status === 403 || r.status === 429 || r.status === 999;
      out.push({
        id: fid("link"),
        ...base,
        severity: soft ? "warning" : "error",
        ruleId: "links.broken",
        title: soft ? `האתר חסם את הבדיקה (${r.status})` : `קישור שבור (${r.status})`,
        evidence: `"${label}" → ${l.absolute}`,
        detail: soft ? "כדאי לפתוח את הקישור ידנית ולוודא שהוא עובד." : undefined,
      });
      continue;
    }
    if (r.notFoundPage) {
      out.push({
        id: fid("link"),
        ...base,
        severity: "error",
        ruleId: "links.not-found-page",
        title: "הקישור מוביל לעמוד \"לא נמצא\"",
        evidence: `"${label}" → ${l.absolute}`,
      });
      continue;
    }
    if (r.redirects > 0 && r.finalUrl && stripSlash(r.finalUrl) !== stripSlash(l.absolute)) {
      out.push({
        id: fid("link"),
        ...base,
        severity: "info",
        ruleId: "links.redirect",
        title: "הקישור עובר דרך הפניה",
        evidence: l.absolute,
        suggestion: r.finalUrl,
      });
    }
    const ext = fileExtension(l.absolute);
    if (ext === "pdf" && r.contentType && !r.contentType.includes("pdf")) {
      out.push({
        id: fid("link"),
        ...base,
        severity: "warning",
        ruleId: "links.content-type",
        title: "קישור ל-PDF שלא מחזיר PDF",
        evidence: `${l.absolute} (${r.contentType})`,
      });
    }
  }
  return out;
}

function stripSlash(u: string): string {
  return u.replace(/\/$/, "").replace(/^http:/, "https:");
}

/** Internal links with a readable target title, for the AI "correct page" check. */
export function linkMatchCandidates(
  checked: PageLink[],
  results: LinkCheckResult[],
): { link: PageLink; result: LinkCheckResult }[] {
  const byHref = new Map(results.map((r) => [r.href, r]));
  const out: { link: PageLink; result: LinkCheckResult }[] = [];
  for (const l of checked) {
    const r = byHref.get(l.absolute);
    if (!r || r.error || r.status >= 400 || r.notFoundPage) continue;
    if (!isInternalUrl(l.absolute)) continue;
    if (!l.text.trim() || l.text.trim().length < 3) continue;
    if (!r.targetTitle && !r.targetH1) continue;
    out.push({ link: l, result: r });
  }
  return out;
}

export function linkVerdictFindings(
  candidates: { link: PageLink; result: LinkCheckResult }[],
  verdicts: LinkVerdict[],
): Finding[] {
  const byId = new Map(candidates.map((c) => [c.link.id, c]));
  const out: Finding[] = [];
  for (const v of verdicts) {
    if (v.verdict !== "mismatch") continue;
    const c = byId.get(v.id);
    if (!c) continue;
    out.push({
      id: fid("link"),
      section: "links",
      severity: "warning",
      ruleId: "links.target-match",
      title: "ייתכן שהקישור מוביל לעמוד הלא נכון",
      evidence: `"${c.link.text}" → ${c.result.targetH1 || c.result.targetTitle}`,
      detail: v.reason,
      selector: c.link.selector,
    });
  }
  return out;
}
