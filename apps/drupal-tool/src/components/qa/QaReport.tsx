import { useEffect, useMemo, useState } from "react";
import { Badge, Button } from "@workspace/ui";
import { SECTION_COLORS, SECTION_LABELS, SEVERITY_LABELS, ruleById } from "../../qa/checklist";
import { counts, downloadReportDocx, printHtml, reportHtml } from "../../qa/export";
import { scoreOf } from "../../qa/runQa";
import type { Finding, QaReport as Report, SectionId, Severity } from "../../qa/types";
import type { PreviewMark } from "./PagePreviewFrame";

const SECTIONS: SectionId[] = ["text", "colors", "links", "structure", "spec"];

const SEVERITY_BADGE: Record<Severity, "danger" | "warning" | "info"> = {
  error: "danger",
  warning: "warning",
  info: "info",
};

type Filter = "all" | Severity;

export function QaReport({
  report,
  onShow,
  onHighlightAll,
}: {
  report: Report;
  onShow: (mark: PreviewMark) => boolean;
  /** Mark every listed finding on the preview (default on; refreshes when dismissals change). */
  onHighlightAll: (marks: PreviewMark[]) => void;
}) {
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<Filter>("all");
  const [busy, setBusy] = useState(false);
  const [exportError, setExportError] = useState("");

  const active = useMemo(() => report.findings.filter((f) => !dismissed.has(f.id)), [report.findings, dismissed]);
  const c = counts(active);
  const score = scoreOf(active);
  const visible = active.filter((f) => filter === "all" || f.severity === filter);

  useEffect(() => {
    const marks: PreviewMark[] = active
      .filter((f): f is Finding & { selector: string } => Boolean(f.selector))
      .map((f) => ({ selector: f.selector, section: f.section }));
    onHighlightAll(marks);
  }, [active, onHighlightAll]);

  const toggleDismiss = (id: string) =>
    setDismissed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const exportPdf = () => {
    setExportError("");
    if (!printHtml(reportHtml(report, active))) setExportError("הדפדפן חסם את החלון. אפשרו חלונות קופצים ונסו שוב.");
  };
  const exportWord = async () => {
    setExportError("");
    setBusy(true);
    try {
      await downloadReportDocx(report, active);
    } catch {
      setExportError("יצירת קובץ ה-Word נכשלה.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold">
            <a
              href={report.finalUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex max-w-full items-center gap-1.5 text-surface-900 underline-offset-2 hover:underline"
              title={report.finalUrl}
            >
              {/* RTL: title first (right), icon last (left of title). */}
              <span className="truncate">{report.pageTitle || "עמוד ללא כותרת"}</span>
              <OpenInNewIcon className="h-4 w-4 shrink-0 text-surface-900" />
            </a>
          </h3>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button size="sm" variant="secondary" onClick={exportPdf}>
            הורדת PDF
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void exportWord()} loading={busy}>
            הורדת Word
          </Button>
        </div>
      </div>
      {exportError && <p className="text-xs text-danger">{exportError}</p>}

      <div className="grid grid-cols-5 gap-2 text-center">
        <Stat label="ציון" value={score} strong />
        <Stat label="שגיאות" value={c.error} tone="text-red-700" onClick={() => setFilter(filter === "error" ? "all" : "error")} active={filter === "error"} />
        <Stat label="אזהרות" value={c.warning} tone="text-amber-700" onClick={() => setFilter(filter === "warning" ? "all" : "warning")} active={filter === "warning"} />
        <Stat label="הערות" value={c.info} tone="text-blue-700" onClick={() => setFilter(filter === "info" ? "all" : "info")} active={filter === "info"} />
        <Stat label="ייתכן" value={c.possible} tone="text-surface-500" />
      </div>
      {dismissed.size > 0 && (
        <p className="text-xs text-surface-500">
          {dismissed.size} ממצאים סומנו כ&quot;לא בעיה&quot; ולא נספרים.
        </p>
      )}

      {report.notes.map((n) => (
        <div key={n} className="rounded-control border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {n}
        </div>
      ))}

      {SECTIONS.filter((s) => s !== "spec" || report.specFileName).map((s) => {
        const list = visible.filter((f) => f.section === s);
        const main = list.filter((f) => !f.lowConfidence);
        const possible = list.filter((f) => f.lowConfidence);
        const total = active.filter((f) => f.section === s).length;
        return (
          <section
            key={s}
            className="rounded-control border border-surface-200"
            style={{ borderColor: `${SECTION_COLORS[s].hex}55` }}
          >
            <header
              className="flex items-center justify-between border-b px-3 py-2"
              style={{
                borderColor: `${SECTION_COLORS[s].hex}40`,
                backgroundColor: SECTION_COLORS[s].soft,
              }}
            >
              <h4 className="flex items-center gap-2 text-sm font-semibold text-surface-900">
                <span
                  className="inline-block size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: SECTION_COLORS[s].hex }}
                  aria-hidden
                />
                {SECTION_LABELS[s]}
              </h4>
              <span className={`text-xs ${total === 0 ? "text-emerald-700" : "text-surface-500"}`}>
                {total === 0 ? "תקין" : `${total} ממצאים`}
              </span>
            </header>
            {main.length === 0 && possible.length === 0 ? (
              <p className="px-3 py-3 text-xs text-surface-500">{total === 0 ? "לא נמצאו בעיות." : "אין ממצאים בסינון הנוכחי."}</p>
            ) : (
              <ul className="divide-y divide-surface-100">
                {main.map((f) => (
                  <FindingRow key={f.id} f={f} onShow={onShow} onDismiss={() => toggleDismiss(f.id)} />
                ))}
              </ul>
            )}
            {possible.length > 0 && (
              <details className="border-t border-surface-100">
                <summary className="cursor-pointer px-3 py-2 text-xs text-surface-600">ייתכן ({possible.length})</summary>
                <ul className="divide-y divide-surface-100">
                  {possible.map((f) => (
                    <FindingRow key={f.id} f={f} onShow={onShow} onDismiss={() => toggleDismiss(f.id)} />
                  ))}
                </ul>
              </details>
            )}
          </section>
        );
      })}

      {dismissed.size > 0 && (
        <details className="rounded-control border border-surface-200">
          <summary className="cursor-pointer px-3 py-2 text-xs text-surface-600">סומנו כ"לא בעיה" ({dismissed.size})</summary>
          <ul className="divide-y divide-surface-100">
            {report.findings
              .filter((f) => dismissed.has(f.id))
              .map((f) => (
                <FindingRow key={f.id} f={f} onShow={onShow} onDismiss={() => toggleDismiss(f.id)} dismissed />
              ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function Stat({
  label,
  value,
  tone = "text-surface-900",
  strong,
  onClick,
  active,
}: {
  label: string;
  value: number;
  tone?: string;
  strong?: boolean;
  onClick?: () => void;
  active?: boolean;
}) {
  const inner = (
    <>
      <div className={`text-xl font-semibold ${tone} ${strong ? "text-2xl" : ""}`}>{value}</div>
      <div className="text-2xs text-surface-500">{label}</div>
    </>
  );
  const cls = `rounded-control border px-2 py-2 ${active ? "border-black" : "border-surface-200"}`;
  return onClick ? (
    <button type="button" onClick={onClick} className={`${cls} hover:bg-surface-50`} aria-pressed={active}>
      {inner}
    </button>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

function FindingRow({
  f,
  onShow,
  onDismiss,
  dismissed,
}: {
  f: Finding;
  onShow: (mark: PreviewMark) => boolean;
  onDismiss: () => void;
  dismissed?: boolean;
}) {
  const [notFound, setNotFound] = useState(false);
  const rule = ruleById(f.ruleId);
  const canShow = Boolean(f.selector);

  const showOnPage = () => {
    if (!f.selector) return;
    setNotFound(!onShow({ selector: f.selector, section: f.section }));
  };

  return (
    <li
      className={`px-3 py-2.5 transition-colors duration-fast ${dismissed ? "opacity-60" : ""} ${
        canShow ? "cursor-pointer hover:bg-surface-50" : ""
      }`}
      onClick={canShow ? showOnPage : undefined}
      onKeyDown={
        canShow
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                showOnPage();
              }
            }
          : undefined
      }
      role={canShow ? "button" : undefined}
      tabIndex={canShow ? 0 : undefined}
      title={canShow ? "הצג בעמוד" : undefined}
    >
      <div className="flex items-start gap-2">
        <span
          className="mt-1.5 inline-block size-2 shrink-0 rounded-full"
          style={{ backgroundColor: SECTION_COLORS[f.section].hex }}
          aria-hidden
        />
        <Badge size="sm" variant={f.lowConfidence ? "default" : SEVERITY_BADGE[f.severity]}>
          {f.lowConfidence ? "ייתכן" : SEVERITY_LABELS[f.severity]}
        </Badge>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-surface-900">{f.title}</p>
          {f.evidence && (
            <p className="mt-1 break-words rounded bg-surface-50 px-2 py-1 font-mono text-xs text-surface-800" dir="auto">
              {f.evidence}
            </p>
          )}
          {f.suggestion && (
            <p className="mt-1 break-words text-xs text-emerald-800" dir="auto">
              <span className="font-semibold">לתיקון: </span>
              {f.suggestion}
            </p>
          )}
          {f.detail && <p className="mt-1 text-xs text-surface-600">{f.detail}</p>}
          {rule && <p className="mt-1 text-2xs text-surface-400">כלל: {rule.title}</p>}
          {notFound && <p className="mt-1 text-2xs text-surface-400">לא נמצא בתצוגה</p>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <button
            type="button"
            className="text-xs text-surface-500 hover:text-black"
            onClick={(e) => {
              e.stopPropagation();
              onDismiss();
            }}
          >
            {dismissed ? "החזרה" : "לא בעיה"}
          </button>
        </div>
      </div>
    </li>
  );
}

/** Open-in-new-window: box with an arrow out (line + tip). */
function OpenInNewIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <polyline points="15 3 21 3 21 9" />
      <line x1="10" y1="14" x2="21" y2="3" />
    </svg>
  );
}
