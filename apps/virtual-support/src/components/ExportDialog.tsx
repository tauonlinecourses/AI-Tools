/**
 * Export selected Virtual Support pages to Word (.docx) or standalone HTML.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Spinner } from "@workspace/ui";
import {
  buildDocxBlob,
  buildHtmlBlob,
  downloadBlob,
  exportFilename,
  orderDocumentsForExport,
  type ExportFormat,
} from "../lib/onenoteExport";
import type { Document, Folder } from "../lib/types";

const UNFILED_KEY = "__unfiled__";

/** Same OneNote-style section colors as DocumentsSidebar (cycled by folder index). */
const SECTION_COLORS = [
  "#1e3a5f",
  "#3b82f6",
  "#0d9488",
  "#64748b",
  "#b45309",
  "#7c3aed",
  "#be123c",
  "#15803d",
];

interface ExportDialogProps {
  folders: Folder[];
  documents: Document[];
  onClose: () => void;
}

export function ExportDialog({ folders, documents, onClose }: ExportDialogProps) {
  const [format, setFormat] = useState<ExportFormat>("docx");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imagesFailed, setImagesFailed] = useState<number | null>(null);
  const topicRefs = useRef<Map<string, HTMLInputElement>>(new Map());

  const sections = useMemo(() => {
    const byFolder = new Map<string | null, Document[]>();
    byFolder.set(null, []);
    for (const f of folders) byFolder.set(f.id, []);
    for (const d of documents) {
      const key = d.folderId && byFolder.has(d.folderId) ? d.folderId : null;
      const list = byFolder.get(key) ?? [];
      list.push(d);
    }
    const list: Array<{
      key: string;
      name: string;
      color: string;
      docs: Document[];
    }> = folders.map((folder, i) => ({
      key: folder.id,
      name: folder.name,
      color: SECTION_COLORS[i % SECTION_COLORS.length]!,
      docs: byFolder.get(folder.id) ?? [],
    }));
    list.push({
      key: UNFILED_KEY,
      name: "ללא תיקייה",
      color: "#94a3b8",
      docs: byFolder.get(null) ?? [],
    });
    return list.filter((s) => s.docs.length > 0);
  }, [folders, documents]);

  const selectedCount = selected.size;

  useEffect(() => {
    if (exporting) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [exporting, onClose]);

  useEffect(() => {
    if (!exporting) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [exporting]);

  // Keep topic checkboxes indeterminate when partially selected.
  useEffect(() => {
    for (const section of sections) {
      const el = topicRefs.current.get(section.key);
      if (!el) continue;
      const ids = section.docs.map((d) => d.id);
      const n = ids.filter((id) => selected.has(id)).length;
      el.indeterminate = n > 0 && n < ids.length;
    }
  }, [sections, selected]);

  function setAll(on: boolean) {
    setSelected(on ? new Set(documents.map((d) => d.id)) : new Set());
  }

  function togglePage(id: string, on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function toggleTopic(ids: string[], on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  async function runExport() {
    if (selectedCount === 0 || exporting) return;
    setExporting(true);
    setError(null);
    setImagesFailed(null);
    try {
      const ordered = orderDocumentsForExport(selected, folders, documents);
      const pages = ordered.map((d) => ({
        title: d.title,
        body: d.body,
        updatedAt: d.updatedAt,
      }));
      const { blob, imagesFailed: failed } =
        format === "html" ? await buildHtmlBlob(pages) : await buildDocxBlob(pages);
      downloadBlob(blob, exportFilename(new Date(), format));
      setImagesFailed(failed);
      if (failed === 0) onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "הייצוא נכשל");
    } finally {
      setExporting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !exporting) onClose();
      }}
    >
      <div
        dir="rtl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-title"
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-[1.5rem] bg-white shadow-xl ring-1 ring-black/5"
      >
        <header className="flex shrink-0 items-center justify-between border-b border-surface-200 px-6 py-4">
          <h2 id="export-title" className="text-base font-semibold text-surface-900">
            ייצוא מסמכים
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={exporting}
            aria-label="סגירה"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-lg text-surface-500 hover:bg-surface-100 disabled:opacity-40"
          >
            ×
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4 text-sm text-surface-800">
          {exporting ? (
            <div className="flex flex-col items-center gap-3 py-10">
              <Spinner />
              <p>
                {format === "html" ? "מכין את קובץ ה-HTML…" : "מכין את קובץ ה-Word…"}
              </p>
              <p className="text-xs text-surface-500">אל תסגרו את החלון עד לסיום.</p>
            </div>
          ) : (
            <>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="text-surface-600" htmlFor="export-format">
                    פורמט לייצוא
                  </label>
                  <select
                    id="export-format"
                    value={format}
                    onChange={(e) => setFormat(e.target.value as ExportFormat)}
                    className="rounded-md border border-surface-300 bg-white px-2 py-1"
                  >
                    <option value="docx">Word (.docx)</option>
                    <option value="html">HTML (.html)</option>
                  </select>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-surface-500">
                    {selectedCount} מתוך {documents.length} עמודים נבחרו
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setAll(true)}
                  >
                    <svg
                      className="me-1 h-3.5 w-3.5"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2.5}
                      aria-hidden
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M4.5 12.75l6 6 9-13.5"
                      />
                    </svg>
                    בחירת הכל
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => setAll(false)}
                  >
                    ניקוי
                  </Button>
                </div>
              </div>

              {documents.length === 0 ? (
                <p className="py-6 text-center text-surface-500">אין עמודים לייצוא.</p>
              ) : (
                <ul className="space-y-3">
                  {sections.map((section) => {
                    const ids = section.docs.map((d) => d.id);
                    const n = ids.filter((id) => selected.has(id)).length;
                    const allOn = n === ids.length && ids.length > 0;
                    return (
                      <li
                        key={section.key}
                        className="overflow-hidden rounded-[1rem] ring-1 ring-surface-200"
                      >
                        <label
                          className="flex cursor-pointer items-center gap-2 border-b border-black/10 px-4 py-2.5 font-medium text-white"
                          style={{ backgroundColor: section.color }}
                        >
                          <input
                            ref={(el) => {
                              if (el) topicRefs.current.set(section.key, el);
                              else topicRefs.current.delete(section.key);
                            }}
                            type="checkbox"
                            checked={allOn}
                            onChange={(e) => toggleTopic(ids, e.target.checked)}
                            className="accent-white"
                          />
                          <span className="min-w-0 flex-1 truncate">{section.name}</span>
                          <span className="text-xs font-normal text-white/80">
                            {n}/{ids.length}
                          </span>
                        </label>
                        <ul className="px-2 py-1">
                          {section.docs.map((doc) => (
                            <li key={doc.id}>
                              <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-surface-50">
                                <input
                                  type="checkbox"
                                  checked={selected.has(doc.id)}
                                  onChange={(e) => togglePage(doc.id, e.target.checked)}
                                />
                                <span className="min-w-0 flex-1 truncate">
                                  {doc.title || "ללא כותרת"}
                                </span>
                              </label>
                            </li>
                          ))}
                        </ul>
                      </li>
                    );
                  })}
                </ul>
              )}

              {error ? <p className="mt-3 text-rose-600">{error}</p> : null}
              {imagesFailed != null && imagesFailed > 0 ? (
                <p className="mt-3 text-amber-700">
                  הקובץ הורד, אבל {imagesFailed} תמונות לא נכללו (כשל בטעינה).
                </p>
              ) : null}
            </>
          )}
        </div>

        <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-surface-200 px-6 py-3">
          {imagesFailed != null && imagesFailed > 0 && !exporting ? (
            <Button onClick={onClose}>סגירה</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={onClose} disabled={exporting}>
                ביטול
              </Button>
              <Button
                onClick={() => void runExport()}
                disabled={exporting || selectedCount === 0}
              >
                ייצוא {selectedCount > 0 ? `${selectedCount} עמודים` : ""}
              </Button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}
