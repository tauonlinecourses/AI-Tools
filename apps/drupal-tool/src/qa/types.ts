/** Shared shapes for the Page QA mode. Browser-safe, no DOM types required. */

export type Severity = "error" | "warning" | "info";

export type SectionId = "text" | "colors" | "links" | "structure" | "spec";

export type Finding = {
  id: string;
  section: SectionId;
  severity: Severity;
  /** Checklist rule id that produced it (see `checklist.ts`). */
  ruleId: string;
  /** Short Hebrew title of the problem. */
  title: string;
  /** Exact text, link or style that has the problem. */
  evidence?: string;
  /** What to change. */
  suggestion?: string;
  /** Extra detail (e.g. AI explanation). */
  detail?: string;
  /** CSS path inside the content root, for highlighting in the preview. */
  selector?: string;
  /** Low-confidence AI findings are grouped under "ייתכן". */
  lowConfidence?: boolean;
};

export type TextBlock = {
  id: string;
  tag: string;
  text: string;
  selector: string;
};

export type PageLink = {
  id: string;
  href: string;
  /** Absolute address (empty when `href` cannot be resolved). */
  absolute: string;
  text: string;
  target: string;
  /** Surrounding sentence, for the "correct page" AI check. */
  context: string;
  selector: string;
};

export type ExtractedPage = {
  title: string;
  h1: string;
  rootSelector: string;
  blocks: TextBlock[];
  links: PageLink[];
  /** Raw `style` attributes in the content root, with their selector. */
  styles: { selector: string; style: string }[];
};

export type FetchedPage = {
  finalUrl: string;
  status: number;
  html: string;
  fetchedAt: string;
};

export type LinkCheckResult = {
  href: string;
  status: number;
  finalUrl: string;
  redirects: number;
  contentType: string;
  targetTitle: string;
  targetH1: string;
  /** Target looks like the site's "page not found" page. */
  notFoundPage: boolean;
  error: string;
};

export type ProofreadIssue = {
  blockId: string;
  quote: string;
  suggestion: string;
  kind: "spelling" | "grammar" | "punctuation" | "wording";
  confidence: "high" | "medium" | "low";
  explanation: string;
};

export type LinkVerdict = {
  id: string;
  verdict: "match" | "unclear" | "mismatch";
  reason: string;
};

export type SpecRequirement = {
  quote: string;
  status: "met" | "not_met" | "unclear";
  evidence: string;
};

export type StageId = "fetch" | "colors" | "links" | "text" | "spec";

export type StageState = "pending" | "running" | "done" | "failed" | "skipped";

export type QaReport = {
  url: string;
  finalUrl: string;
  pageTitle: string;
  checkedAt: string;
  checklistVersion: string;
  findings: Finding[];
  /** Stage-level notes (e.g. "stylesheets failed to load"). */
  notes: string[];
  stats: { blocks: number; links: number; textNodes: number };
  specFileName?: string;
};
