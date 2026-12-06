/** Text rules that need no AI, and turning AI proofreading into findings. */

import { DEFAULT_CHECKLIST, type QaChecklist } from "./checklist";
import type { Finding, ProofreadIssue, TextBlock } from "./types";

let seq = 0;
function fid(): string {
  seq += 1;
  return `text-${seq}`;
}

const HEB = "\\u0590-\\u05FF";
/** A Hebrew word with Latin letters glued on (keyboard layout slip), e.g. "שלוםt". */
const MIXED_RE = new RegExp(`[${HEB}]+[A-Za-z]+[${HEB}]*|[A-Za-z]+[${HEB}]+`, "g");
const REPEATED_RE = new RegExp(`(^|[\\s(])([${HEB}A-Za-z]{2,})\\s+\\2(?=[\\s.,;:!?)]|$)`, "g");

function excerpt(text: string, index: number, length: number): string {
  const start = Math.max(0, index - 20);
  const end = Math.min(text.length, index + length + 20);
  return (start > 0 ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "");
}

function visible(s: string): string {
  return s.replace(/ /g, "␣");
}

export function offlineTextFindings(
  blocks: TextBlock[],
  checklist: QaChecklist = DEFAULT_CHECKLIST,
): Finding[] {
  const out: Finding[] = [];
  for (const b of blocks) {
    const t = b.text;
    const add = (f: Omit<Finding, "id" | "section" | "selector">) =>
      out.push({ id: fid(), section: "text", selector: b.selector, ...f });

    // Double spaces (inside the text, not at the edges).
    const dbl = /\S( {2,})\S/.exec(t);
    if (dbl) {
      add({
        severity: "warning",
        ruleId: "text.spaces",
        title: "רווח כפול",
        evidence: visible(excerpt(t, dbl.index, dbl[0].length)),
        suggestion: "להשאיר רווח אחד.",
      });
    }

    // Space before punctuation.
    const before = /[^\s] +([.,;:!?])(?=\s|$)/.exec(t);
    if (before) {
      add({
        severity: "warning",
        ruleId: "text.spaces",
        title: "רווח לפני סימן פיסוק",
        evidence: visible(excerpt(t, before.index, before[0].length)),
        suggestion: `למחוק את הרווח לפני "${before[1]}".`,
      });
    }

    // Missing space after punctuation (Hebrew letter on both sides, skip numbers like 2.5 and urls).
    const after = new RegExp(`[${HEB}][,;:!?.]([${HEB}])`).exec(t);
    if (after && !/https?:|www\./.test(t)) {
      add({
        severity: "warning",
        ruleId: "text.spaces",
        title: "חסר רווח אחרי סימן פיסוק",
        evidence: excerpt(t, after.index, after[0].length),
        suggestion: "להוסיף רווח אחרי סימן הפיסוק.",
      });
    }

    // Repeated word.
    REPEATED_RE.lastIndex = 0;
    const rep = REPEATED_RE.exec(t);
    if (rep) {
      add({
        severity: "warning",
        ruleId: "text.repeated-word",
        title: "מילה כפולה",
        evidence: excerpt(t, rep.index, rep[0].length),
        suggestion: `למחוק את "${rep[2]}" השני.`,
      });
    }

    // Brackets and quotes.
    const opens = (t.match(/\(/g) ?? []).length;
    const closes = (t.match(/\)/g) ?? []).length;
    if (opens !== closes) {
      add({
        severity: "warning",
        ruleId: "text.brackets",
        title: "סוגריים לא סגורים",
        evidence: excerpt(t, 0, Math.min(t.length, 60)),
        suggestion: `יש ${opens} סוגריים פותחים ו-${closes} סוגרים.`,
      });
    }
    // Only plain double quotes: ״ (gershayim) and " also appear inside acronyms (ד"ר, ת"א).
    const quotes = t.replace(new RegExp(`[${HEB}]["״][${HEB}]`, "g"), "").match(/["“”]/g) ?? [];
    if (quotes.length % 2 === 1) {
      add({
        severity: "info",
        ruleId: "text.brackets",
        title: "מספר מירכאות אי זוגי",
        evidence: excerpt(t, 0, Math.min(t.length, 60)),
      });
    }

    // Latin letters inside a Hebrew word.
    MIXED_RE.lastIndex = 0;
    const mixed = MIXED_RE.exec(t);
    if (mixed) {
      add({
        severity: "warning",
        ruleId: "text.mixed-script",
        title: "אותיות לועזיות בתוך מילה עברית",
        evidence: mixed[0],
        detail: excerpt(t, mixed.index, mixed[0].length),
      });
    }

    for (const p of checklist.text.preferredSpellings) {
      const i = t.indexOf(p.wrong);
      if (i >= 0) {
        add({
          severity: "warning",
          ruleId: "text.preferred-spelling",
          title: "כתיב לא אחיד",
          evidence: excerpt(t, i, p.wrong.length),
          suggestion: p.right,
        });
      }
    }

    const lower = t.toLowerCase();
    for (const phrase of checklist.text.bannedPhrases) {
      const i = lower.indexOf(phrase.toLowerCase());
      if (i >= 0) {
        add({
          severity: "error",
          ruleId: "text.banned",
          title: "טקסט זמני בעמוד",
          evidence: excerpt(t, i, phrase.length),
        });
      }
    }

    if (checklist.text.forbidDashes) {
      const d = /[—–]/.exec(t);
      if (d) {
        add({
          severity: "info",
          ruleId: "text.dashes",
          title: "קו מפריד ארוך",
          evidence: excerpt(t, d.index, 1),
          suggestion: "להחליף בנקודה, פסיק או נקודתיים.",
        });
      }
    }
  }
  return out;
}

/** Group blocks into AI batches under a character budget. */
export function batchBlocks(blocks: TextBlock[], maxChars = 6000): TextBlock[][] {
  const batches: TextBlock[][] = [];
  let current: TextBlock[] = [];
  let size = 0;
  for (const b of blocks) {
    const text = b.text.length > maxChars ? { ...b, text: b.text.slice(0, maxChars) } : b;
    if (size + text.text.length > maxChars && current.length > 0) {
      batches.push(current);
      current = [];
      size = 0;
    }
    current.push(text);
    size += text.text.length;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

function normalizeQuote(s: string): string {
  return s.replace(/\s+/g, " ").replace(/[״“”]/g, '"').replace(/[׳‘’]/g, "'").trim();
}

/**
 * AI issues become findings only when their quote really appears in the block
 * (guards against invented quotes) and the suggestion changes something.
 */
export function proofreadFindings(blocks: TextBlock[], issues: ProofreadIssue[]): Finding[] {
  const byId = new Map(blocks.map((b) => [b.id, b]));
  const out: Finding[] = [];
  const seen = new Set<string>();
  for (const issue of issues) {
    const block = byId.get(issue.blockId);
    if (!block) continue;
    const quote = issue.quote.trim();
    if (!quote) continue;
    if (!normalizeQuote(block.text).includes(normalizeQuote(quote))) continue;
    if (normalizeQuote(quote) === normalizeQuote(issue.suggestion)) continue;
    const key = `${block.id}|${normalizeQuote(quote)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const kindLabel: Record<ProofreadIssue["kind"], string> = {
      spelling: "שגיאת כתיב",
      grammar: "שגיאת דקדוק",
      punctuation: "פיסוק",
      wording: "ניסוח",
    };
    out.push({
      id: fid(),
      section: "text",
      severity: issue.kind === "wording" || issue.confidence === "low" ? "info" : issue.kind === "spelling" ? "error" : "warning",
      ruleId: "text.spelling",
      title: kindLabel[issue.kind] ?? "שגיאה",
      evidence: quote,
      suggestion: issue.suggestion,
      detail: issue.explanation,
      selector: block.selector,
      lowConfidence: issue.confidence === "low",
    });
  }
  return out;
}
