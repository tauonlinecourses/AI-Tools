/**
 * Re-test the Ask pipeline against the cases in `ask_eval_cases`.
 *
 *   pnpm --filter virtual-support eval
 *   EVAL_EVERY=3 pnpm --filter virtual-support eval   # cheap: every 3rd curated case only
 *
 * Cases come from two places: the curated set in scripts/eval-cases.json
 * (with categories and follow-up history) and the active rows of
 * ask_eval_cases (category "logged"). Runs every case through the real
 * pipeline (dev Supabase + OpenAI, no ask_log rows written) and checks:
 *   search   — an expected page was among the pages sent to the model
 *   outcome  — answered vs refused as expected
 *   citation — an expected page was cited
 * Prints one line per case, a summary (also per category), and failure
 * details; writes a JSON
 * report to eval-results/ (git-ignored) for before/after comparison.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createVsServiceClient } from "../server/vsSupabase";
import { askDetailed, PIPELINE_VERSION } from "../server/askHandler";
import {
  formatTally,
  scoreCase,
  summarize,
  summarizeByCategory,
  type CaseScore,
  type EvalCase,
} from "../server/evalScoring";

const mark = (v: boolean | null) => (v === null ? "·" : v ? "✓" : "✗");

describe("ask eval", () => {
  it("runs all active eval cases", async () => {
    const client = createVsServiceClient();
    const { data, error } = await client
      .from("ask_eval_cases")
      .select("id, question, expected_outcome, expected_document_ids, note")
      .eq("active", true)
      .order("created_at", { ascending: true });
    if (error) throw new Error(error.message);
    const file = JSON.parse(
      readFileSync(join(__dirname, "eval-cases.json"), "utf8")
    ) as { cases: Array<Omit<EvalCase, "note"> & { note?: string }> };
    const every = Math.max(1, Math.floor(Number(process.env.EVAL_EVERY)) || 1);
    const curated = file.cases.map((c) => ({ ...c, note: c.note ?? null }));
    // A sampled run skips logged cases: their number grows, and the sample
    // must stay the same size (and cost) between before/after runs.
    const cases: EvalCase[] =
      every > 1
        ? curated.filter((_, i) => i % every === 0)
        : [
            ...curated,
            ...((data ?? []) as EvalCase[]).map((c) => ({ ...c, category: "logged" })),
          ];
    expect(cases.length, "no eval cases").toBeGreaterThan(0);

    const { data: docs } = await client.from("documents").select("id, title");
    const titleById = new Map((docs ?? []).map((d) => [d.id as string, d.title as string]));
    const title = (id: string) => titleById.get(id) ?? `(missing page ${id.slice(0, 8)})`;

    const rows: Array<{
      case: EvalCase;
      score: CaseScore;
      outcome: string;
      answer: string;
      pagesSent: Array<{ title: string; similarity: number }>;
      cited: string[];
    }> = [];

    console.log(`\nPipeline ${PIPELINE_VERSION} — ${cases.length} cases`);
    console.log("search outcome citation | result   | category       | question");
    for (const c of cases) {
      const d = await askDetailed({ question: c.question, history: c.history });
      const cited = d.result.cited ? d.result.sources.map((s) => s.documentId) : [];
      const score = scoreCase(c, {
        outcome: d.outcome,
        sentDocumentIds: d.pagesSent.map((p) => p.documentId),
        citedDocumentIds: cited,
        answer: d.result.answer,
      });
      rows.push({
        case: c,
        score,
        outcome: d.outcome,
        // For uncited cases, show what the model wrote (the user saw the
        // not-covered sentence).
        answer: d.modelAnswer ?? d.result.answer,
        pagesSent: d.pagesSent.map((p) => ({ title: p.title, similarity: p.similarity })),
        cited: cited.map(title),
      });
      console.log(
        `  ${mark(score.search)}      ${mark(score.outcome)}       ${mark(score.citation)}    | ${d.outcome.padEnd(8)} | ${(c.category ?? "").padEnd(14)} | ${c.question}`
      );
    }

    const summary = summarize(rows.map((r) => r.score));
    console.log(
      `\nSUMMARY  passed ${summary.passed}/${summary.cases} · search ${formatTally(summary.search)} · outcome ${formatTally(summary.outcome)} · citation ${formatTally(summary.citation)}`
    );

    const byCategory = summarizeByCategory(
      rows.map((r) => ({ category: r.case.category, passed: r.score.passed }))
    );
    console.log(
      `BY CATEGORY  ${byCategory.map((c) => `${c.category} ${c.passed}/${c.total}`).join(" · ")}`
    );

    const failures = rows.filter((r) => !r.score.passed);
    for (const f of failures) {
      console.log(`\n✗ [${f.case.category ?? "other"}] ${f.case.question}`);
      console.log(
        `  expected: ${f.case.expected_outcome}${
          f.case.expected_document_ids.length
            ? ` → ${f.case.expected_document_ids.map(title).join(" | ")}`
            : ""
        }${f.case.note ? `  (${f.case.note})` : ""}`
      );
      console.log(`  got: ${f.outcome}`);
      console.log(
        `  pages sent: ${
          f.pagesSent.map((p) => `${p.title} (${p.similarity.toFixed(2)})`).join(" | ") || "none"
        }`
      );
      console.log(`  cited: ${f.cited.join(" | ") || "none"}`);
      if (f.score.content === false) {
        console.log(`  answer is missing: ${f.case.expected_answer_contains!.join(" | ")}`);
      }
      console.log(`  answer: ${f.answer.replace(/\s+/g, " ").slice(0, 200)}`);
    }

    const dir = join(__dirname, "..", "eval-results");
    mkdirSync(dir, { recursive: true });
    const reportFile = join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    writeFileSync(
      reportFile,
      JSON.stringify(
        { pipelineVersion: PIPELINE_VERSION, ranAt: new Date().toISOString(), summary, byCategory, rows },
        null,
        2
      ),
      "utf8"
    );
    console.log(`\nReport: ${reportFile}`);
  });
});
