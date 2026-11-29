/** Runs every Page QA stage and builds the report. */

import * as api from "./api";
import { DEFAULT_CHECKLIST, type QaChecklist } from "./checklist";
import { colorFindings, inlineStyleFindings, sampleTextColors } from "./colors";
import { extractPage, findContentRoot, structureFindings } from "./extract";
import {
  linkMatchCandidates,
  linksToCheck,
  linkVerdictFindings,
  networkLinkFindings,
  offlineLinkFindings,
} from "./links";
import { parseHtml, sanitizeHtml } from "./sanitize";
import { compareSpec, pageOutline, requirementFindings, type SpecDocument } from "./spec";
import { batchBlocks, offlineTextFindings, proofreadFindings } from "./text";
import type { Finding, LinkCheckResult, QaReport, StageId, StageState } from "./types";
import { parsePageUrl } from "./url";

export type RenderedPage = {
  doc: Document;
  /** Stylesheets that did not load (the colour check is less reliable then). */
  failedStylesheets: number;
};

export type QaRunOptions = {
  input: string;
  checklist?: QaChecklist;
  spec?: SpecDocument | null;
  useAi?: boolean;
  /** Renders the safe page copy in the preview frame and resolves when styles have loaded. */
  render: (srcdoc: string) => Promise<RenderedPage>;
  onStage: (stage: StageId, state: StageState, note?: string) => void;
  signal?: AbortSignal;
};

async function inBatches<T, R>(items: T[], size: number, parallel: number, fn: (batch: T[]) => Promise<R>): Promise<R[]> {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size));
  const out: R[] = [];
  for (let i = 0; i < batches.length; i += parallel) {
    out.push(...(await Promise.all(batches.slice(i, i + parallel).map(fn))));
  }
  return out;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function runQa(opts: QaRunOptions): Promise<QaReport> {
  const checklist = opts.checklist ?? DEFAULT_CHECKLIST;
  const useAi = opts.useAi ?? true;
  const findings: Finding[] = [];
  const notes: string[] = [];
  const aborted = () => opts.signal?.aborted === true;

  const parsed = parsePageUrl(opts.input);
  if (!parsed.ok) throw new Error(parsed.error);

  // 1. Fetch.
  opts.onStage("fetch", "running");
  let fetched: Awaited<ReturnType<typeof api.fetchPage>>;
  try {
    fetched = await api.fetchPage(parsed.url);
  } catch (err) {
    opts.onStage("fetch", "failed", errorText(err));
    throw err;
  }
  if (fetched.status >= 400) {
    opts.onStage("fetch", "failed", `העמוד החזיר שגיאה ${fetched.status}`);
    throw new Error(`העמוד החזיר שגיאה ${fetched.status}. בדקו את הכתובת.`);
  }
  if (fetched.truncated) notes.push("העמוד גדול מאוד ונבדק רק בחלקו.");
  const pageUrl = fetched.finalUrl;
  const srcdoc = sanitizeHtml(fetched.html, pageUrl);
  const doc = parseHtml(srcdoc);
  const page = extractPage(doc, pageUrl);
  if (page.rootSelector === "body") notes.push("אזור התוכן הראשי לא נמצא, לכן נבדק כל העמוד.");
  opts.onStage("fetch", "done");

  // Instant checks.
  findings.push(...offlineLinkFindings(page.links, checklist));
  findings.push(...offlineTextFindings(page.blocks, checklist));
  findings.push(...structureFindings(doc, page, checklist.structure.requireH1));
  findings.push(...inlineStyleFindings(page.styles));

  // 2. Colours (rendered copy).
  let textNodes = 0;
  const colorsTask = (async () => {
    opts.onStage("colors", "running");
    try {
      const rendered = await opts.render(srcdoc);
      const samples = sampleTextColors(rendered.doc);
      textNodes = samples.length;
      findings.push(...colorFindings(samples, checklist));
      if (rendered.failedStylesheets > 0) {
        notes.push(`${rendered.failedStylesheets} קובצי עיצוב של האתר לא נטענו, לכן בדיקת הצבעים פחות מדויקת.`);
      }
      opts.onStage("colors", "done");
    } catch (err) {
      notes.push(`בדיקת הצבעים נכשלה: ${errorText(err)}`);
      opts.onStage("colors", "failed", errorText(err));
    }
  })();

  // 3. Links (network, then AI target match).
  const linksTask = (async () => {
    opts.onStage("links", "running");
    try {
      const toCheck = linksToCheck(page.links);
      const results: LinkCheckResult[] = (
        await inBatches(toCheck, 40, 2, async (batch) => (await api.checkLinks(batch.map((l) => l.absolute))).results)
      ).flat();
      // Every occurrence of a checked address gets the result.
      const all = page.links.filter((l) => results.some((r) => r.href === l.absolute));
      findings.push(...networkLinkFindings(dedupeBySelector(all), results));
      if (useAi && !aborted()) {
        const candidates = linkMatchCandidates(toCheck, results);
        const verdicts = (
          await inBatches(candidates, 30, 2, async (batch) =>
            (
              await api.linkMatch(
                batch.map((c) => ({
                  id: c.link.id,
                  linkText: c.link.text,
                  context: c.link.context,
                  targetTitle: c.result.targetTitle,
                  targetH1: c.result.targetH1,
                })),
              )
            ).verdicts,
          )
        ).flat();
        findings.push(...linkVerdictFindings(candidates, verdicts));
      }
      opts.onStage("links", "done");
    } catch (err) {
      notes.push(`בדיקת הקישורים נכשלה: ${errorText(err)}`);
      opts.onStage("links", "failed", errorText(err));
    }
  })();

  // 4. Proofreading (AI).
  const textTask = (async () => {
    if (!useAi) {
      opts.onStage("text", "skipped");
      return;
    }
    opts.onStage("text", "running");
    try {
      const batches = batchBlocks(page.blocks, 6000);
      const issues = (
        await inBatches(batches, 1, 3, async ([batch]) =>
          (await api.proofread(batch.map((b) => ({ id: b.id, text: b.text })), checklist.text.preferredSpellings)).issues,
        )
      ).flat();
      findings.push(...proofreadFindings(page.blocks, issues));
      opts.onStage("text", "done");
    } catch (err) {
      notes.push(`הגהת הטקסט נכשלה: ${errorText(err)}`);
      opts.onStage("text", "failed", errorText(err));
    }
  })();

  // 5. Spec.
  const specTask = (async () => {
    if (!opts.spec) {
      opts.onStage("spec", "skipped");
      return;
    }
    opts.onStage("spec", "running");
    try {
      findings.push(...compareSpec(opts.spec, page.blocks, page.links, pageUrl));
      if (useAi) {
        const { el: root } = findContentRoot(doc);
        const images = Array.from(root.querySelectorAll("img")).map((i) => i.getAttribute("alt") || (i.getAttribute("src") ?? "").split("/").pop() || "");
        const { requirements } = await api.specCompare(opts.spec.text, pageOutline(page.h1 || page.title, page.blocks, page.links, images));
        findings.push(...requirementFindings(requirements));
      }
      opts.onStage("spec", "done");
    } catch (err) {
      notes.push(`ההשוואה למסמך נכשלה: ${errorText(err)}`);
      opts.onStage("spec", "failed", errorText(err));
    }
  })();

  await Promise.all([colorsTask, linksTask, textTask, specTask]);

  return {
    url: parsed.url,
    finalUrl: pageUrl,
    pageTitle: page.h1 || page.title,
    checkedAt: new Date().toISOString(),
    checklistVersion: checklist.version,
    findings: sortFindings(findings),
    notes,
    stats: { blocks: page.blocks.length, links: page.links.length, textNodes },
    specFileName: opts.spec?.fileName,
  };
}

function dedupeBySelector<T extends { selector: string }>(xs: T[]): T[] {
  const seen = new Set<string>();
  return xs.filter((x) => (seen.has(x.selector) ? false : (seen.add(x.selector), true)));
}

const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 } as const;

export function sortFindings(fs: Finding[]): Finding[] {
  return [...fs].sort(
    (a, b) =>
      Number(!!a.lowConfidence) - Number(!!b.lowConfidence) || SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity],
  );
}

/** 100 minus weighted problems, floored at 0. Dismissed findings don't count. */
export function scoreOf(findings: Finding[]): number {
  let penalty = 0;
  for (const f of findings) {
    if (f.lowConfidence) continue;
    penalty += f.severity === "error" ? 6 : f.severity === "warning" ? 2 : 0.5;
  }
  return Math.max(0, Math.round(100 - penalty));
}
