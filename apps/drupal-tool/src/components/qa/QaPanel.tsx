import { useCallback, useRef, useState } from "react";
import { Button, Input, Spinner } from "@workspace/ui";
import { SECTION_COLORS } from "../../qa/checklist";
import { runQa } from "../../qa/runQa";
import { readSpecFile, type SpecDocument } from "../../qa/spec";
import type { QaReport as Report, SectionId, StageId, StageState } from "../../qa/types";
import { parsePageUrl } from "../../qa/url";
import { ChecklistView } from "./ChecklistView";
import { PagePreviewFrame, type PagePreviewHandle, type PreviewMark } from "./PagePreviewFrame";
import { QaReport } from "./QaReport";

const STAGES: { id: StageId; label: string; section?: SectionId }[] = [
  { id: "fetch", label: "טעינת העמוד" },
  { id: "colors", label: "צבעים", section: "colors" },
  { id: "links", label: "קישורים", section: "links" },
  { id: "text", label: "הגהה", section: "text" },
  { id: "spec", label: "מסמך הנחיות", section: "spec" },
];

const FETCH_COLOR = { hex: "#64748b", soft: "rgba(100, 116, 139, 0.14)" };

const INITIAL_STAGES: Record<StageId, StageState> = {
  fetch: "pending",
  colors: "pending",
  links: "pending",
  text: "pending",
  spec: "pending",
};

export function QaPanel() {
  const [showChecklist, setShowChecklist] = useState(false);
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

  const highlightFinding = useCallback((mark: PreviewMark) => preview.current?.highlight(mark) ?? false, []);
  const highlightAllFindings = useCallback((marks: PreviewMark[]) => {
    preview.current?.highlightAll(marks);
  }, []);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-surface-200 pb-2">
        {/* RTL: first group sits on the right (URL / upload / AI / run). */}
        {!showChecklist && (
          <form
            className="flex min-w-0 flex-1 flex-wrap items-center justify-start gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!running) void run();
            }}
          >
            <div className="flex min-w-[220px] max-w-lg flex-1 items-center gap-2">
              <label htmlFor="qa-page-url" className="shrink-0 text-sm font-semibold text-surface-900">
                קישור לעמוד:
              </label>
              <div className="min-w-0 flex-1">
                <Input
                  id="qa-page-url"
                  placeholder="https://innovative-learning.tau.ac.il/..."
                  value={input}
                  onChange={(e) => {
                    setInput(e.target.value);
                    if (inputError) setInputError("");
                  }}
                  aria-invalid={inputError ? true : undefined}
                  className={inputError ? "border-danger" : ""}
                  dir="ltr"
                  disabled={running}
                />
              </div>
            </div>
            <div className="flex items-center">
              <label htmlFor="qa-spec" className="me-2 shrink-0 text-sm font-semibold text-surface-900">
                העלאת מסמך הטמעה להשוואה
              </label>
              <input
                ref={fileRef}
                id="qa-spec"
                type="file"
                accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                disabled={running}
                onChange={(e) => void onSpecFile(e.target.files?.[0])}
                className="max-w-[200px] text-xs file:me-2 file:rounded-control file:border file:border-surface-300 file:bg-white file:px-2 file:py-1 file:text-xs"
              />
              <label className="flex h-9 items-center gap-2 text-sm text-surface-700">
                <input
                  type="checkbox"
                  checked={useAi}
                  onChange={(e) => setUseAi(e.target.checked)}
                  disabled={running}
                />
                הגהה ובדיקות AI
              </label>
            </div>
            <div className="flex items-center gap-2">
              {/* RTL: button first (right), alert last (left of the button). */}
              <Button type="submit" loading={running} disabled={running || specLoading}>
                הרצת בדיקה
              </Button>
              {inputError && (
                <p className="max-w-[14rem] text-xs text-danger" role="alert">
                  {inputError}
                </p>
              )}
            </div>
          </form>
        )}
        {showChecklist && <div className="min-w-0 flex-1" />}

        {/* RTL order: stages, then checklist last = leftmost on the row. */}
        {!showChecklist && started && (
          <ol className="flex shrink-0 flex-wrap gap-2 text-xs">
            {STAGES.map((s) => {
              const color = s.section ? SECTION_COLORS[s.section] : FETCH_COLOR;
              const state = stages[s.id];
              const failed = state === "failed";
              const skipped = state === "skipped";
              const pending = state === "pending";
              return (
                <li
                  key={s.id}
                  className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium ${
                    failed
                      ? "border-red-200 bg-red-50 text-red-800"
                      : skipped
                        ? "border-surface-200 bg-surface-50 text-surface-400 opacity-40"
                        : ""
                  }`}
                  style={
                    failed || skipped
                      ? undefined
                      : {
                          borderColor: pending ? `${color.hex}55` : color.hex,
                          backgroundColor: pending ? "transparent" : color.soft,
                          color: pending ? `${color.hex}99` : color.hex,
                        }
                  }
                >
                  {state === "running" && <Spinner size="sm" />}
                  <span
                    className="inline-block size-1.5 shrink-0 rounded-full"
                    style={{
                      backgroundColor: failed ? "#b91c1c" : skipped ? "#94a3b8" : color.hex,
                    }}
                    aria-hidden
                  />
                  {s.label}
                  {state === "failed" && " ✗"}
                </li>
              );
            })}
          </ol>
        )}
        <button
          type="button"
          aria-pressed={showChecklist}
          onClick={() => setShowChecklist((v) => !v)}
          className={`shrink-0 rounded-control border px-3 py-1.5 text-sm font-semibold transition-colors duration-fast ${
            showChecklist
              ? "border-black bg-black text-white"
              : "border-surface-200 bg-white text-surface-600 hover:bg-surface-50 hover:text-surface-900"
          }`}
        >
          צ&apos;קליסט
        </button>
      </div>

      {showChecklist ? (
        <div className="min-h-0 flex-1 overflow-auto">
          <ChecklistView />
        </div>
      ) : (
        <>
          {(specError || specLoading) && (
            <p className={`-mt-1 text-xs ${specError ? "text-danger" : "text-surface-500"}`}>
              {specLoading ? "קורא את המסמך..." : specError}
            </p>
          )}

          {error && (
            <div className="shrink-0 rounded-control border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              {error}
            </div>
          )}

          <div className={`grid min-h-0 flex-1 grid-cols-1 gap-4 lg:grid-cols-2 ${started ? "" : "hidden"}`}>
            <div className="min-h-0 overflow-auto pe-1">
              {report ? (
                <QaReport
                  report={report}
                  onShow={highlightFinding}
                  onHighlightAll={highlightAllFindings}
                />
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
        </>
      )}
    </div>
  );
}
