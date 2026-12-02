/**
 * Scoring for the Ask re-test set (pure, unit-tested).
 * A check is `null` when it does not apply (e.g. no search check for a
 * case that expects a refusal).
 */

import type { AskOutcome } from "./askHandler.js";

export type EvalCase = {
  id: string;
  question: string;
  expected_outcome: "answer" | "refuse";
  /** Any one of these pages counts as found/cited. */
  expected_document_ids: string[];
  note: string | null;
  /** Kind of case, for the per-category summary (e.g. "exact-term"). */
  category?: string;
  /** Earlier chat turns, for follow-up questions. */
  history?: Array<{ role: "user" | "assistant"; content: string }>;
  /** Text the answer must contain (e.g. a link from the page), all of them. */
  expected_answer_contains?: string[];
};

export type EvalObservation = {
  outcome: AskOutcome;
  /** Document ids sent to the model, in rank order. */
  sentDocumentIds: string[];
  /** Document ids cited in the answer (empty unless cited). */
  citedDocumentIds: string[];
  /** The answer the user saw. */
  answer?: string;
};

export type CaseScore = {
  /** An expected page was among the pages sent to the model. */
  search: boolean | null;
  /** Answered vs refused as expected. */
  outcome: boolean;
  /** An expected page was cited in the answer. */
  citation: boolean | null;
  /** The answer contains every expected_answer_contains text (absent if none). */
  content?: boolean;
  passed: boolean;
};

export function scoreCase(c: EvalCase, obs: EvalObservation): CaseScore {
  // "uncited" answers reach the user as the not-covered sentence, so they
  // count as a refusal here.
  if (c.expected_outcome === "refuse") {
    const outcome = obs.outcome !== "answered";
    return { search: null, outcome, citation: null, passed: outcome };
  }

  const expected = new Set(c.expected_document_ids);
  const hasExpected = expected.size > 0;
  const outcome = obs.outcome === "answered";
  const search = hasExpected
    ? obs.sentDocumentIds.some((id) => expected.has(id))
    : null;
  const citation = hasExpected
    ? obs.citedDocumentIds.some((id) => expected.has(id))
    : null;
  const content = c.expected_answer_contains?.length
    ? c.expected_answer_contains.every((t) => (obs.answer ?? "").includes(t))
    : undefined;
  const passed = outcome && search !== false && citation !== false && content !== false;
  return { search, outcome, citation, content, passed };
}

export type CheckTally = { passed: number; total: number };

export type EvalSummary = {
  cases: number;
  passed: number;
  search: CheckTally;
  outcome: CheckTally;
  citation: CheckTally;
};

export function summarize(scores: CaseScore[]): EvalSummary {
  const tally = (pick: (s: CaseScore) => boolean | null): CheckTally => {
    const applicable = scores.map(pick).filter((v): v is boolean => v !== null);
    return {
      passed: applicable.filter(Boolean).length,
      total: applicable.length,
    };
  };
  return {
    cases: scores.length,
    passed: scores.filter((s) => s.passed).length,
    search: tally((s) => s.search),
    outcome: tally((s) => s.outcome),
    citation: tally((s) => s.citation),
  };
}

export function formatTally(t: CheckTally): string {
  return t.total === 0 ? "n/a" : `${t.passed}/${t.total}`;
}

/** Cases passed per category, in first-seen order. Missing category → "other". */
export function summarizeByCategory(
  rows: Array<{ category?: string; passed: boolean }>
): Array<{ category: string; passed: number; total: number }> {
  const byCategory = new Map<string, { passed: number; total: number }>();
  for (const row of rows) {
    const key = row.category || "other";
    const tally = byCategory.get(key) ?? { passed: 0, total: 0 };
    tally.total += 1;
    if (row.passed) tally.passed += 1;
    byCategory.set(key, tally);
  }
  return [...byCategory].map(([category, t]) => ({ category, ...t }));
}
