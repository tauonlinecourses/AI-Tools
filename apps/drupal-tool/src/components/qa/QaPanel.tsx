import { useRef, useState } from "react";
import { Button, Input, Spinner } from "@workspace/ui";
import { runQa } from "../../qa/runQa";
import { readSpecFile, type SpecDocument } from "../../qa/spec";
import type { QaReport as Report, StageId, StageState } from "../../qa/types";
import { parsePageUrl } from "../../qa/url";
import { ChecklistView } from "./ChecklistView";
import { PagePreviewFrame, type PagePreviewHandle } from "./PagePreviewFrame";
import { QaReport } from "./QaReport";

type Tab = "check" | "checklist";

const STAGES: { id: StageId; label: string }[] = [
  { id: "fetch", label: "טעינת העמוד" },
  { id: "colors", label: "צבעים" },
  { id: "links", label: "קישורים" },
  { id: "text", label: "הגהה" },
  { id: "spec", label: "מסמך הנחיות" },
];

const INITIAL_STAGES: Record<StageId, StageState> = {
  fetch: "pending",
  colors: "pending",
  links: "pending",
  text: "pending",
  spec: "pending",
};

export function QaPanel() {
  const [tab, setTab] = useState<Tab>("check");
  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div className="flex shrink-0 gap-4 border-b border-surface-200 text-sm" role="tablist" aria-label="בדיקת QA">
        {(
          [
            { id: "check", label: "בדיקת עמוד" },
            { id: "checklist", label: "צ'קליסט" },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`-mb-px border-b-2 px-1 pb-2 ${
              tab === t.id ? "border-black font-semibold text-surface-900" : "border-transparent text-surface-500 hover:text-surface-900"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className={tab === "check" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
        <PageCheck />
      </div>
      {tab === "checklist" && (
        <div className="min-h-0 flex-1 overflow-auto">
          <ChecklistView />
        </div>
      )}
    </div>
  );
}

function PageCheck() {
  const [input, setInput] = useState("");
  const [inputError, setInputError] = useState("");
  const [useAi, setUseAi] = useState(true);
  const [spec, setSpec] = useState<SpecDocument | null>(null);
  const [specError, setSpecError] = useState("");
  const [specLoading, setSpecLoading] = useState(false);
  const [running, setRunning] = useState(false);
  const [stages, setStages] = useState<Record<StageId, StageState>>(INITIAL_STAGES);
  const [error, setError] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const preview = useRef<PagePreviewHandle>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const onSpecFile = async (file: File | undefined) => {
    setSpecError("");
    setSpec(null);
    if (!file) return;
    setSpecLoading(true);
    try {
      const doc = await readSpecFile(file);
      if (doc.paragraphs.length === 0) throw new Error("לא נמצא טקסט במסמך.");
      setSpec(doc);
    } catch (err) {
      setSpecError(err instanceof Error ? err.message : "קריאת המסמך נכשלה.");
      if (fileRef.current) fileRef.current.value = "";
    } finally {
      setSpecLoading(false);
    }
  };

  const run = async () => {
    const parsed = parsePageUrl(input);
    if (!parsed.ok) {
      setInputError(parsed.error);
      return;
    }
    setInputError("");
    setError("");
    setReport(null);
    setRunning(true);
    setStages(INITIAL_STAGES);
    try {
      const result = await runQa({
        input: parsed.url,
        spec,
        useAi,
        render: (srcdoc) => {
          const p = preview.current;
          if (!p) return Promise.reject(new Error("התצוגה המקדימה לא זמינה."));
          return p.render(srcdoc);
        },
        onStage: (stage, state) => setStages((s) => ({ ...s, [stage]: state })),
      });
      setReport(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "הבדיקה נכשלה.");
    } finally {
      setRunning(false);
    }
  };

  const started = running || report !== null || error !== "";

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <form
        className="flex shrink-0 flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!running) void run();
        }}
      >
        <div className="min-w-[260px] flex-1">
          <Input
            label="כתובת העמוד"
            placeholder="https://innovative-learning.tau.ac.il/..."
            value={input}
            onChange={(e) => setInput(e.target.value)}
            error={inputError || undefined}
            dir="ltr"
            disabled={running}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-sm font-semibold text-surface-900" htmlFor="qa-spec">
            מסמך הנחיות (Word, לא חובה)
          </label>
          <input
            ref={fileRef}
            id="qa-spec"
            type="file"
            accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            disabled={running}
            onChange={(e) => void onSpecFile(e.target.files?.[0])}
            className="max-w-[240px] text-xs file:me-2 file:rounded-control file:border file:border-surface-300 file:bg-white file:px-2 file:py-1 file:text-xs"
          />
        </div>
        <label className="flex h-9 items-center gap-2 text-sm text-surface-700">
          <input type="checkbox" checked={useAi} onChange={(e) => setUseAi(e.target.checked)} disabled={running} />
          הגהה ובדיקות AI
        </label>
        <Button type="submit" loading={running} disabled={running || specLoading}>
          הרצת בדיקה
        </Button>
      </form>
      {(specError || spec || specLoading) && (
        <p className={`-mt-1 text-xs ${specError ? "text-danger" : "text-surface-500"}`}>
          {specLoading
            ? "קורא את המסמך..."
            : specError || (spec ? `המסמך "${spec.fileName}" נקרא: ${spec.paragraphs.length} פסקאות, ${spec.links.length} קישורים.` : "")}
        </p>
      )}

      {started && (
        <ol className="flex shrink-0 flex-wrap gap-2 text-xs">
          {STAGES.map((s) => (
            <li
              key={s.id}
              className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 ${
                stages[s.id] === "done"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : stages[s.id] === "failed"
                    ? "border-red-200 bg-red-50 text-red-800"
                    : stages[s.id] === "running"
                      ? "border-surface-300 bg-white text-surface-900"
                      : "border-surface-200 bg-surface-50 text-surface-400"
              }`}
            >
              {stages[s.id] === "running" && <Spinner size="sm" />}
              {s.label}
              {stages[s.id] === "done" && " ✓"}
              {stages[s.id] === "failed" && " ✗"}
              {stages[s.id] === "skipped" && " (דילוג)"}
            </li>
          ))}
        </ol>
      )}

      {error && <div className="shrink-0 rounded-control border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</div>}

      <div className={`grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-2 ${started ? "" : "hidden"}`}>
        <div className="min-h-0 overflow-auto pe-1">
          {report ? (
            <QaReport report={report} onShow={(sel) => preview.current?.highlight(sel) ?? false} />
          ) : running ? (
            <div className="flex h-full items-center justify-center gap-2 text-sm text-surface-500">
              <Spinner /> בודק את העמוד...
            </div>
          ) : null}
        </div>
        <PagePreviewFrame ref={preview} className="min-h-[320px] rounded-control border border-surface-200" />
      </div>

      {!started && (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-sm text-surface-500">
          <p>הדביקו כתובת של עמוד באתר הלמידה החדשנית וקבלו דוח QA:</p>
          <p>שגיאות כתיב, צבעי טקסט, קישורים שבורים או לא נכונים, ותאימות למסמך ההנחיות.</p>
        </div>
      )}
    </div>
  );
}
