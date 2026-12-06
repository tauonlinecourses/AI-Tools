/**
 * Import OneNote sections exported to Word (.docx): each file becomes a topic
 * (or goes into an existing one) and each OneNote page becomes a page, with
 * its OneNote date kept as "last edited". Only adds pages, never changes or
 * deletes existing ones.
 */
import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { Button, Spinner } from "@workspace/ui";
import { createDocument, createFolder, indexDocument } from "../lib/dataClient";
import { sanitizeDocHtml } from "../lib/docHtml";
import { uploadDataImages } from "../lib/docImages";
import { readOneNoteDocx, type OneNotePage } from "../lib/onenoteImport";
import type { Document, Folder } from "../lib/types";

const NEW_TOPIC = "__new__";

interface ImportFile {
  key: string;
  fileName: string;
  /** Default name for a new topic (the file name without .docx). */
  topicName: string;
  /** Existing folder id, or NEW_TOPIC. */
  target: string;
  pages: Array<OneNotePage & { selected: boolean }>;
  error?: string;
}

interface ImportSummary {
  imported: number;
  topicsCreated: number;
  imagesFailed: number;
  tablesFlattened: string[];
  indexFailed: string[];
  failed: Array<{ title: string; message: string }>;
}

interface ImportDialogProps {
  folders: Folder[];
  documents: Document[];
  onClose: () => void;
  /** Called after an import so the page list reloads. */
  onImported: () => void | Promise<void>;
}

const dateFormat = new Intl.DateTimeFormat("he-IL", {
  dateStyle: "short",
  timeStyle: "short",
});

function normTitle(title: string): string {
  return title.trim().replace(/\s+/g, " ").toLowerCase();
}

export function ImportDialog({
  folders,
  documents,
  onClose,
  onImported,
}: ImportDialogProps) {
  const [files, setFiles] = useState<ImportFile[]>([]);
  const [reading, setReading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number; title: string } | null>(null);
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const importing = progress !== null;

  // Closing the tab mid-import would leave it half done.
  useEffect(() => {
    if (!importing) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [importing]);

  useEffect(() => {
    if (importing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [importing, onClose]);

  /** Titles already in each folder (key "" = unfiled), for duplicate warnings. */
  const existingTitles = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const d of documents) {
      const key = d.folderId ?? "";
      if (!map.has(key)) map.set(key, new Set());
      map.get(key)!.add(normTitle(d.title));
    }
    return map;
  }, [documents]);

  function isDuplicate(file: ImportFile, page: OneNotePage): boolean {
    if (file.target === NEW_TOPIC) return false;
    return existingTitles.get(file.target)?.has(normTitle(page.title)) ?? false;
  }

  async function addFiles(list: FileList | File[]) {
    const docx = Array.from(list).filter((f) => /\.docx$/i.test(f.name));
    if (docx.length === 0) return;
    setReading(true);
    const added: ImportFile[] = [];
    for (const file of docx) {
      const topicName = file.name.replace(/\.docx$/i, "").trim();
      const sameName = folders.find(
        (f) => normTitle(f.name) === normTitle(topicName)
      );
      const target = sameName?.id ?? NEW_TOPIC;
      const key = `${file.name}-${file.size}-${file.lastModified}`;
      try {
        const pages = await readOneNoteDocx(file);
        const dupes =
          target === NEW_TOPIC ? null : existingTitles.get(target) ?? null;
        added.push({
          key,
          fileName: file.name,
          topicName,
          target,
          pages: pages.map((p) => ({
            ...p,
            selected: !dupes?.has(normTitle(p.title)),
          })),
          error:
            pages.length === 0
              ? "לא נמצאו בקובץ עמודי OneNote (כותרת, תאריך ושעה בראש כל עמוד)."
              : undefined,
        });
      } catch (err) {
        added.push({
          key,
          fileName: file.name,
          topicName,
          target,
          pages: [],
          error: `לא ניתן לקרוא את הקובץ: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }
    setFiles((prev) => [
      ...prev.filter((f) => !added.some((a) => a.key === f.key)),
      ...added,
    ]);
    setReading(false);
  }

  function updateFile(key: string, change: (f: ImportFile) => ImportFile) {
    setFiles((prev) => prev.map((f) => (f.key === key ? change(f) : f)));
  }

  function setTarget(key: string, target: string) {
    updateFile(key, (f) => {
      const dupes = target === NEW_TOPIC ? null : existingTitles.get(target) ?? null;
      return {
        ...f,
        target,
        pages: f.pages.map((p) => ({
          ...p,
          selected: !dupes?.has(normTitle(p.title)),
        })),
      };
    });
  }

  const selectedCount = files.reduce(
    (n, f) => n + f.pages.filter((p) => p.selected).length,
    0
  );

  async function runImport() {
    const result: ImportSummary = {
      imported: 0,
      topicsCreated: 0,
      imagesFailed: 0,
      tablesFlattened: [],
      indexFailed: [],
      failed: [],
    };
    const total = selectedCount;
    let done = 0;
    setProgress({ done, total, title: "" });

    for (const file of files) {
      const pages = file.pages.filter((p) => p.selected);
      if (pages.length === 0) continue;

      let folderId: string;
      if (file.target === NEW_TOPIC) {
        try {
          const folder = await createFolder(file.topicName.trim() || file.fileName);
          folderId = folder.id;
          result.topicsCreated += 1;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          for (const p of pages) result.failed.push({ title: p.title, message });
          done += pages.length;
          setProgress({ done, total, title: "" });
          continue;
        }
      } else {
        folderId = file.target;
      }

      for (const page of pages) {
        setProgress({ done, total, title: page.title });
        try {
          const cleaned = sanitizeDocHtml(page.html, { collapseWhitespace: true });
          const uploaded = await uploadDataImages(cleaned);
          result.imagesFailed += uploaded.failed;
          const doc = await createDocument({
            title: page.title,
            body: uploaded.html,
            folderId,
            updatedAt: page.updatedAt ?? undefined,
          });
          result.imported += 1;
          if (page.hasTable) result.tablesFlattened.push(page.title);
          try {
            await indexDocument(doc.id);
          } catch {
            result.indexFailed.push(page.title);
          }
        } catch (err) {
          result.failed.push({
            title: page.title,
            message: err instanceof Error ? err.message : String(err),
          });
        }
        done += 1;
        setProgress({ done, total, title: page.title });
      }
    }

    setProgress(null);
    setSummary(result);
    await onImported();
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    if (!importing && !summary) void addFiles(e.dataTransfer.files);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !importing) onClose();
      }}
    >
      <div
        dir="rtl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-title"
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-[1.5rem] bg-white shadow-xl ring-1 ring-black/5"
      >
        <header className="flex shrink-0 items-center justify-between border-b border-surface-200 px-6 py-4">
          <h2 id="import-title" className="text-base font-semibold text-surface-900">
            ייבוא מ-OneNote
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={importing}
            aria-label="סגירה"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-lg text-surface-500 hover:bg-surface-100 disabled:opacity-40"
          >
            ×
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4 text-sm text-surface-800">
          {summary ? (
            <SummaryView summary={summary} />
          ) : progress ? (
            <div className="flex flex-col items-center gap-3 py-10">
              <Spinner />
              <p>
                מייבא עמוד {Math.min(progress.done + 1, progress.total)} מתוך{" "}
                {progress.total}
              </p>
              <p className="max-w-full truncate text-surface-500">{progress.title}</p>
              <div className="h-2 w-full max-w-sm overflow-hidden rounded-full bg-surface-100">
                <div
                  className="h-full bg-[#80397B] transition-all"
                  style={{
                    width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%`,
                  }}
                />
              </div>
              <p className="text-xs text-surface-500">אל תסגרו את החלון עד לסיום.</p>
            </div>
          ) : (
            <>
              <details className="mb-3 rounded-lg bg-surface-50 px-4 py-3 text-surface-700">
                <summary className="cursor-pointer font-medium">איך מייצאים מ-OneNote?</summary>
                <ol className="mt-2 list-decimal space-y-1 ps-5">
                  <li>
                    פתחו את המחברת ב-OneNote בשולחן העבודה (
                    <bdi dir="ltr">File → Edit in Desktop App</bdi>)
                  </li>
                  <li>
                    בחרו את הנושא (Section) שאתם רוצים לייבא לכלי ואז ייצאו את המסמך כקובץ
                    Word (
                    <bdi dir="ltr">File → Export → Section → Word File → Export</bdi>)
                  </li>
                  <li>
                    שמרו את הקובץ (מומלץ בשלב זה לעבור עליו ולערוך אותו אם צריך) וגררו
                    אותו לכאן. הכלי מחלק את הקובץ לעמודים לפי החלוקה
                    שהייתה במחברת ומוסיף אותם לרשימת העמודים בנושא שנבחר
                  </li>
                </ol>
              </details>

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={onDrop}
                className={`flex flex-col items-center gap-2 rounded-[1rem] border-2 border-dashed px-4 py-6 text-center ${
                  dragOver ? "border-[#80397B] bg-[#80397B]/5" : "border-surface-300"
                }`}
              >
                {reading ? (
                  <p className="flex items-center gap-2 text-surface-600">
                    <Spinner size="sm" /> קורא את הקובץ…
                  </p>
                ) : (
                  <>
                    <p className="text-surface-600">גררו לכאן קובצי Word שיוצאו מ-OneNote</p>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => inputRef.current?.click()}
                    >
                      בחירת קבצים
                    </Button>
                  </>
                )}
                <input
                  ref={inputRef}
                  type="file"
                  accept=".docx"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) void addFiles(e.target.files);
                    e.target.value = "";
                  }}
                />
              </div>

              {files.map((file) => (
                <section key={file.key} className="mt-4 rounded-[1rem] ring-1 ring-surface-200">
                  <div className="flex flex-wrap items-center gap-2 border-b border-surface-200 px-4 py-3">
                    <span className="min-w-0 flex-1 truncate font-medium" title={file.fileName}>
                      {file.fileName}
                    </span>
                    <button
                      type="button"
                      onClick={() => setFiles((prev) => prev.filter((f) => f.key !== file.key))}
                      className="text-xs text-surface-500 hover:text-rose-600"
                    >
                      הסרה
                    </button>
                  </div>

                  {file.error ? (
                    <p className="px-4 py-3 text-rose-600">{file.error}</p>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
                        <label className="text-surface-600" htmlFor={`target-${file.key}`}>
                          לנושא:
                        </label>
                        <select
                          id={`target-${file.key}`}
                          value={file.target}
                          onChange={(e) => setTarget(file.key, e.target.value)}
                          className="rounded-md border border-surface-300 bg-white px-2 py-1"
                        >
                          <option value={NEW_TOPIC}>נושא חדש</option>
                          {folders.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.name}
                            </option>
                          ))}
                        </select>
                        {file.target === NEW_TOPIC ? (
                          <input
                            value={file.topicName}
                            onChange={(e) =>
                              updateFile(file.key, (f) => ({ ...f, topicName: e.target.value }))
                            }
                            placeholder="שם הנושא"
                            aria-label="שם הנושא החדש"
                            className="min-w-0 flex-1 rounded-md border border-surface-300 px-2 py-1"
                          />
                        ) : null}
                      </div>

                      <div className="flex items-center gap-3 px-4 pb-1 text-xs text-surface-500">
                        <span>
                          {file.pages.filter((p) => p.selected).length} מתוך {file.pages.length} עמודים
                          נבחרו
                        </span>
                        <button
                          type="button"
                          className="underline"
                          onClick={() =>
                            updateFile(file.key, (f) => ({
                              ...f,
                              pages: f.pages.map((p) => ({ ...p, selected: true })),
                            }))
                          }
                        >
                          בחירת הכול
                        </button>
                        <button
                          type="button"
                          className="underline"
                          onClick={() =>
                            updateFile(file.key, (f) => ({
                              ...f,
                              pages: f.pages.map((p) => ({ ...p, selected: false })),
                            }))
                          }
                        >
                          ניקוי
                        </button>
                      </div>

                      <ul className="px-2 pb-3">
                        {file.pages.map((page, i) => {
                          const dup = isDuplicate(file, page);
                          return (
                            <li key={i}>
                              <label className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 hover:bg-surface-50">
                                <input
                                  type="checkbox"
                                  checked={page.selected}
                                  onChange={(e) =>
                                    updateFile(file.key, (f) => ({
                                      ...f,
                                      pages: f.pages.map((p, j) =>
                                        j === i ? { ...p, selected: e.target.checked } : p
                                      ),
                                    }))
                                  }
                                  className="mt-0.5"
                                />
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate">{page.title}</span>
                                  <span className="block text-xs text-surface-500">
                                    {page.updatedAt
                                      ? `עודכן ${dateFormat.format(new Date(page.updatedAt))}`
                                      : "תאריך לא זוהה"}
                                    {page.imageCount > 0 ? ` · ${page.imageCount} תמונות` : ""}
                                    {page.hasTable ? " · טבלה תומר לפסקאות" : ""}
                                  </span>
                                  {dup ? (
                                    <span className="block text-xs text-amber-700">
                                      כבר קיים עמוד בשם זה בנושא — לא נבחר כדי למנוע כפילות
                                    </span>
                                  ) : null}
                                </span>
                              </label>
                            </li>
                          );
                        })}
                      </ul>
                    </>
                  )}
                </section>
              ))}
            </>
          )}
        </div>

        <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-surface-200 px-6 py-3">
          {summary ? (
            <Button onClick={onClose}>סגירה</Button>
          ) : (
            <>
              <Button variant="ghost" onClick={onClose} disabled={importing}>
                ביטול
              </Button>
              <Button
                onClick={() => void runImport()}
                disabled={importing || reading || selectedCount === 0}
              >
                ייבוא {selectedCount > 0 ? `${selectedCount} עמודים` : ""}
              </Button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}

function SummaryView({ summary }: { summary: ImportSummary }) {
  return (
    <div className="space-y-3 py-2">
      <p className="text-base font-medium text-emerald-700">
        ✓ יובאו {summary.imported} עמודים
        {summary.topicsCreated > 0 ? ` ונוצרו ${summary.topicsCreated} נושאים` : ""}.
      </p>
      {summary.failed.length > 0 ? (
        <SummaryList
          tone="error"
          title={`${summary.failed.length} עמודים לא יובאו:`}
          items={summary.failed.map((f) => `${f.title} — ${f.message}`)}
        />
      ) : null}
      {summary.indexFailed.length > 0 ? (
        <SummaryList
          tone="warn"
          title="נשמרו, אבל העדכון לחיפוש נכשל. פתחו כל עמוד ושמרו אותו שוב:"
          items={summary.indexFailed}
        />
      ) : null}
      {summary.imagesFailed > 0 ? (
        <p className="text-amber-700">
          {summary.imagesFailed} תמונות לא הועלו והוסרו מהעמודים. אפשר להדביק אותן ידנית.
        </p>
      ) : null}
      {summary.tablesFlattened.length > 0 ? (
        <SummaryList
          tone="info"
          title="בעמודים אלה הייתה טבלה, והיא הומרה לפסקאות. כדאי לבדוק אותם:"
          items={summary.tablesFlattened}
        />
      ) : null}
      <p className="text-surface-500">
        קבצים שצורפו בתוך עמודי OneNote (PDF, Word וכו׳) לא מיובאים.
      </p>
    </div>
  );
}

function SummaryList({
  title,
  items,
  tone,
}: {
  title: string;
  items: string[];
  tone: "error" | "warn" | "info";
}) {
  const color =
    tone === "error" ? "text-rose-600" : tone === "warn" ? "text-amber-700" : "text-surface-700";
  return (
    <div className={color}>
      <p>{title}</p>
      <ul className="mt-1 list-disc ps-5">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </div>
  );
}
