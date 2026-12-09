import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { Button, Input, Spinner } from "@workspace/ui";
import {
  bodyToEditorHtml,
  DOC_BODY_CLASS,
  editorHtmlToBody,
  sanitizeDocHtml,
} from "../lib/docHtml";
import { uploadDataImages, uploadPastedImage } from "../lib/docImages";
import { applyTextAlign, blocksInRange, textAlignAt } from "../lib/editorAlign";
import type { TextAlign } from "../lib/docHtml";
import type { Document, Folder } from "../lib/types";
import { ViewerExpandButton } from "./ViewerExpandButton";

type FormatCommand =
  | "bold"
  | "italic"
  | "underline"
  | "insertUnorderedList"
  | "insertOrderedList"
  | "formatBlock"
  | "createLink"
  | "unlink";

type EditorMarks = {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  ul: boolean;
  ol: boolean;
  block: "p" | "h1" | "h2" | "h3" | "h4" | "";
  /** Side the current line lines up on; null when the cursor is outside. */
  align: TextAlign | null;
};

const EMPTY_MARKS: EditorMarks = {
  bold: false,
  italic: false,
  underline: false,
  ul: false,
  ol: false,
  block: "",
  align: null,
};

/** Set alignment, or else the side the text direction lines it up on. */
function effectiveAlign(node: Node | null, root: HTMLElement): TextAlign {
  const explicit = textAlignAt(node, root);
  if (explicit) return explicit;
  const el = node instanceof HTMLElement ? node : node?.parentElement ?? root;
  return getComputedStyle(el).direction === "ltr" ? "left" : "right";
}

function ToolbarBtn({
  label,
  title,
  active,
  disabled,
  onMouseDown,
  children,
}: {
  label?: string;
  title: string;
  active?: boolean;
  disabled?: boolean;
  onMouseDown: (e: ReactMouseEvent<HTMLButtonElement>) => void;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={onMouseDown}
      className={`inline-flex h-8 min-w-8 items-center justify-center rounded-md px-2 text-sm font-medium transition-colors disabled:opacity-40 ${
        active
          ? "bg-[#80397B]/15 text-[#80397B]"
          : "text-surface-700 hover:bg-surface-100"
      }`}
    >
      {children ?? label}
    </button>
  );
}

interface DocEditorProps {
  initial: Document | null;
  folders: Folder[];
  folderId: string | null;
  busy?: boolean;
  deleting?: boolean;
  error?: string | null;
  expanded?: boolean;
  onToggleExpand?: () => void;
  onSave: (input: {
    title: string;
    body: string;
    folderId: string | null;
  }) => void | Promise<void>;
  onCancel: () => void;
  /** Shown only when editing an existing document. */
  onDelete?: () => void;
  /** Opens the OneNote (Word export) import dialog. Shown on new-page only. */
  onImport?: () => void;
}

function extractImageBlob(data: DataTransfer | null): Blob | null {
  if (!data) return null;

  if (data.files && data.files.length > 0) {
    for (let i = 0; i < data.files.length; i += 1) {
      const file = data.files[i]!;
      if (
        file.type.startsWith("image/") ||
        /\.(png|jpe?g|gif|webp)$/i.test(file.name)
      ) {
        return file;
      }
    }
  }

  if (data.items) {
    for (let i = 0; i < data.items.length; i += 1) {
      const item = data.items[i]!;
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) return file;
      }
    }
  }

  return null;
}

export function DocEditor({
  initial,
  folders,
  folderId: initialFolderId,
  busy,
  deleting,
  error,
  expanded = false,
  onToggleExpand,
  onSave,
  onCancel,
  onDelete,
  onImport,
}: DocEditorProps) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [folderId, setFolderId] = useState<string | null>(
    initial?.folderId ?? initialFolderId
  );
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [marks, setMarks] = useState<EditorMarks>(EMPTY_MARKS);
  const editorRef = useRef<HTMLDivElement | null>(null);
  const initialIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const id = initial?.id ?? null;
    if (initialIdRef.current === id && editorRef.current) return;
    initialIdRef.current = id;
    setTitle(initial?.title ?? "");
    setFolderId(initial?.folderId ?? initialFolderId);
    setUploadError(null);
    if (editorRef.current) {
      editorRef.current.innerHTML = bodyToEditorHtml(initial?.body ?? "");
    }
  }, [initial?.id, initial?.title, initial?.body, initial?.folderId, initialFolderId]);

  const refreshMarks = useCallback(() => {
    const el = editorRef.current;
    if (!el) {
      setMarks(EMPTY_MARKS);
      return;
    }
    const sel = document.getSelection();
    if (!sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) {
      setMarks(EMPTY_MARKS);
      return;
    }
    const blockRaw = (
      document.queryCommandValue("formatBlock") || ""
    ).toLowerCase();
    const block: EditorMarks["block"] =
      blockRaw === "h1" ||
      blockRaw === "h2" ||
      blockRaw === "h3" ||
      blockRaw === "h4" ||
      blockRaw === "p"
        ? blockRaw
        : blockRaw === "div" || blockRaw === ""
          ? "p"
          : "";
    setMarks({
      bold: document.queryCommandState("bold"),
      italic: document.queryCommandState("italic"),
      underline: document.queryCommandState("underline"),
      ul: document.queryCommandState("insertUnorderedList"),
      ol: document.queryCommandState("insertOrderedList"),
      block,
      align: effectiveAlign(sel.anchorNode, el),
    });
  }, []);

  useEffect(() => {
    function onSelChange() {
      refreshMarks();
    }
    document.addEventListener("selectionchange", onSelChange);
    return () => document.removeEventListener("selectionchange", onSelChange);
  }, [refreshMarks]);

  const runFormat = useCallback(
    (command: FormatCommand, value?: string) => {
      const el = editorRef.current;
      if (!el || busy || uploading) return;
      el.focus();
      if (command === "createLink") {
        const existing = document.queryCommandValue("createLink") || "";
        const url = window.prompt("כתובת קישור (URL)", existing || "https://");
        if (url === null) return;
        const trimmed = url.trim();
        if (!trimmed) {
          document.execCommand("unlink");
        } else {
          const href = /^https?:\/\//i.test(trimmed)
            ? trimmed
            : `https://${trimmed}`;
          document.execCommand("createLink", false, href);
          // Open external links in a new tab after save/display sanitize too.
          const sel = document.getSelection();
          const node = sel?.anchorNode?.parentElement?.closest("a");
          if (node) {
            node.setAttribute("target", "_blank");
            node.setAttribute("rel", "noopener noreferrer");
          }
        }
      } else if (command === "formatBlock") {
        const tag = (value ?? "p").replace(/[<>]/g, "");
        document.execCommand("formatBlock", false, `<${tag}>`);
      } else {
        document.execCommand(command, false, value);
      }
      refreshMarks();
    },
    [busy, uploading, refreshMarks]
  );

  /** Align the line(s) in the selection to the left or right. */
  const onAlignMouseDown = useCallback(
    (align: TextAlign) => (e: ReactMouseEvent<HTMLButtonElement>) => {
      e.preventDefault(); // keep the selection in the editor
      const el = editorRef.current;
      if (!el || busy || uploading) return;
      el.focus();
      const sel = document.getSelection();
      if (!sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) return;
      let blocks = blocksInRange(el, sel.getRangeAt(0));
      if (blocks.length === 0) {
        // Typed text with no paragraph around it yet: make one first.
        document.execCommand("formatBlock", false, "<p>");
        if (sel.rangeCount > 0) blocks = blocksInRange(el, sel.getRangeAt(0));
      }
      applyTextAlign(blocks, align);
      refreshMarks();
    },
    [busy, uploading, refreshMarks]
  );

  /** Keep selection when clicking toolbar (don't steal focus before command). */
  const onToolbarMouseDown = useCallback(
    (command: FormatCommand, value?: string) =>
      (e: ReactMouseEvent<HTMLButtonElement>) => {
        e.preventDefault();
        runFormat(command, value);
      },
    [runFormat]
  );

  const insertHtmlAtCursor = useCallback((html: string) => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    const ok = document.execCommand("insertHTML", false, html);
    if (!ok) {
      el.innerHTML = `${el.innerHTML}${html}`;
    }
  }, []);

  const handlePaste = useCallback(
    (e: ClipboardEvent<HTMLDivElement>) => {
      const data = e.clipboardData;
      if (!data) return;

      const imageBlob = extractImageBlob(data);
      const html = data.getData("text/html");
      const plain = data.getData("text/plain");

      const htmlLooksLikeDocs =
        Boolean(html) &&
        (/<p[\s>]/i.test(html) ||
          /<li[\s>]/i.test(html) ||
          /<h[1-6][\s>]/i.test(html) ||
          /font-weight/i.test(html) ||
          /docs-internal/i.test(html) ||
          /urn:schemas-microsoft/i.test(html));

      if (imageBlob && !htmlLooksLikeDocs) {
        e.preventDefault();
        setUploading(true);
        setUploadError(null);
        void (async () => {
          try {
            const result = await uploadPastedImage(imageBlob);
            if (!result.ok || !result.publicUrl) {
              setUploadError(
                result.skipped
                  ? "Supabase לא מוגדר — לא ניתן להעלות תמונות."
                  : result.message ?? "העלאת התמונה נכשלה"
              );
              return;
            }
            insertHtmlAtCursor(
              `<img src="${result.publicUrl}" alt="" loading="lazy" />`
            );
          } finally {
            setUploading(false);
          }
        })();
        return;
      }

      if (htmlLooksLikeDocs && html) {
        e.preventDefault();
        setUploading(true);
        setUploadError(null);
        void (async () => {
          try {
            let cleaned = sanitizeDocHtml(html, { collapseWhitespace: true });
            cleaned = (await uploadDataImages(cleaned)).html;
            if (!cleaned.trim() && plain.trim()) {
              cleaned = sanitizeDocHtml(
                plain
                  .split(/\n{2,}/)
                  .map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`)
                  .join("")
              );
            }
            insertHtmlAtCursor(cleaned);
          } finally {
            setUploading(false);
          }
        })();
        return;
      }

      if (plain && !htmlLooksLikeDocs) {
        e.preventDefault();
        const escaped = plain
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");
        const asHtml = escaped
          .split(/\n{2,}/)
          .map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`)
          .join("");
        insertHtmlAtCursor(asHtml);
      }
    },
    [insertHtmlAtCursor]
  );

  const handleSave = useCallback(() => {
    const body = editorHtmlToBody(editorRef.current?.innerHTML ?? "");
    void onSave({ title, body, folderId });
  }, [onSave, title, folderId]);

  const onEditorInput = useCallback((_e: FormEvent<HTMLDivElement>) => {}, []);

  const canSave = title.trim().length > 0 && !busy && !uploading;

  const saveLabel = busy ? (
    <span className="inline-flex items-center gap-2">
      <Spinner size="sm" />
      שומר…
    </span>
  ) : (
    "שמירה"
  );

  return (
    <div dir="rtl" className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden p-4 sm:p-6">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-surface-900">
          {initial ? "עריכת מסמך" : "מסמך חדש"}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          {onToggleExpand ? (
            <ViewerExpandButton
              expanded={expanded}
              onToggle={onToggleExpand}
            />
          ) : null}
          {initial && onDelete ? (
            <button
              type="button"
              onClick={onDelete}
              disabled={busy || deleting}
              title="מחיקת מסמך"
              aria-label="מחיקת מסמך"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-rose-600 hover:bg-rose-50 disabled:opacity-50"
            >
              {deleting ? (
                <Spinner size="sm" />
              ) : (
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-4 w-4"
                  aria-hidden
                >
                  <path d="M3 6h18" />
                  <path d="M8 6V4h8v2" />
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                  <path d="M10 11v6M14 11v6" />
                </svg>
              )}
            </button>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            onClick={onCancel}
            disabled={busy || deleting}
          >
            ביטול
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!canSave || deleting}
            onClick={handleSave}
          >
            {saveLabel}
          </Button>
        </div>
      </header>

      <div className="shrink-0">
        <Input
          label="כותרת"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="לדוגמה: איפוס סיסמה"
          disabled={busy}
        />
      </div>

      <div className="flex shrink-0 flex-col gap-1.5">
        <label className="text-sm font-medium text-surface-800">תיקייה</label>
        <select
          dir="rtl"
          value={folderId ?? ""}
          onChange={(e) =>
            setFolderId(e.target.value ? e.target.value : null)
          }
          disabled={busy}
          className="rounded-control border border-surface-200 bg-white px-3 py-2 text-sm text-surface-900 shadow-sm outline-none focus:border-sky-400 focus:ring-2 focus:ring-sky-100 disabled:opacity-60"
        >
          <option value="">ללא תיקייה</option>
          {folders.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-1.5">
        <label className="shrink-0 text-sm font-medium text-surface-800">
          תוכן המסמך
        </label>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-control border border-surface-200 bg-white shadow-sm">
          <div
            role="toolbar"
            aria-label="עיצוב טקסט"
            className="flex shrink-0 flex-wrap items-center gap-0.5 border-b border-surface-200 bg-surface-50 px-1.5 py-1"
          >
            <ToolbarBtn
              title="מודגש"
              active={marks.bold}
              disabled={busy || uploading}
              onMouseDown={onToolbarMouseDown("bold")}
            >
              <span className="font-bold">B</span>
            </ToolbarBtn>
            <ToolbarBtn
              title="נטוי"
              active={marks.italic}
              disabled={busy || uploading}
              onMouseDown={onToolbarMouseDown("italic")}
            >
              <span className="italic">I</span>
            </ToolbarBtn>
            <ToolbarBtn
              title="קו תחתון"
              active={marks.underline}
              disabled={busy || uploading}
              onMouseDown={onToolbarMouseDown("underline")}
            >
              <span className="underline">U</span>
            </ToolbarBtn>
            <span className="mx-1 h-5 w-px bg-surface-200" aria-hidden />
            <ToolbarBtn
              title="H1"
              active={marks.block === "h1"}
              disabled={busy || uploading}
              onMouseDown={onToolbarMouseDown("formatBlock", "h1")}
              label="H1"
            />
            <ToolbarBtn
              title="H2"
              active={marks.block === "h2"}
              disabled={busy || uploading}
              onMouseDown={onToolbarMouseDown("formatBlock", "h2")}
              label="H2"
            />
            <ToolbarBtn
              title="p"
              active={marks.block === "p"}
              disabled={busy || uploading}
              onMouseDown={onToolbarMouseDown("formatBlock", "p")}
              label="p"
            />
            <span className="mx-1 h-5 w-px bg-surface-200" aria-hidden />
            <ToolbarBtn
              title="רשימת תבליטים"
              active={marks.ul}
              disabled={busy || uploading}
              onMouseDown={onToolbarMouseDown("insertUnorderedList")}
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                <circle cx="5" cy="7" r="1.5" />
                <circle cx="5" cy="12" r="1.5" />
                <circle cx="5" cy="17" r="1.5" />
                <rect x="9" y="6" width="11" height="2" rx="1" />
                <rect x="9" y="11" width="11" height="2" rx="1" />
                <rect x="9" y="16" width="11" height="2" rx="1" />
              </svg>
            </ToolbarBtn>
            <ToolbarBtn
              title="רשימה ממוספרת"
              active={marks.ol}
              disabled={busy || uploading}
              onMouseDown={onToolbarMouseDown("insertOrderedList")}
            >
              <span className="text-[0.7rem] font-semibold leading-none tracking-tight">
                123
              </span>
            </ToolbarBtn>
            <span className="mx-1 h-5 w-px bg-surface-200" aria-hidden />
            <ToolbarBtn
              title="יישור לימין"
              active={marks.align === "right"}
              disabled={busy || uploading}
              onMouseDown={onAlignMouseDown("right")}
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                <rect x="4" y="5" width="16" height="2" rx="1" />
                <rect x="10" y="9" width="10" height="2" rx="1" />
                <rect x="4" y="13" width="16" height="2" rx="1" />
                <rect x="10" y="17" width="10" height="2" rx="1" />
              </svg>
            </ToolbarBtn>
            <ToolbarBtn
              title="יישור לשמאל"
              active={marks.align === "left"}
              disabled={busy || uploading}
              onMouseDown={onAlignMouseDown("left")}
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                <rect x="4" y="5" width="16" height="2" rx="1" />
                <rect x="4" y="9" width="10" height="2" rx="1" />
                <rect x="4" y="13" width="16" height="2" rx="1" />
                <rect x="4" y="17" width="10" height="2" rx="1" />
              </svg>
            </ToolbarBtn>
            <span className="mx-1 h-5 w-px bg-surface-200" aria-hidden />
            <ToolbarBtn
              title="הוספת קישור"
              disabled={busy || uploading}
              onMouseDown={onToolbarMouseDown("createLink")}
            >
              <svg
                className="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                aria-hidden
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1"
                />
              </svg>
            </ToolbarBtn>
            <ToolbarBtn
              title="הסרת קישור"
              disabled={busy || uploading}
              onMouseDown={onToolbarMouseDown("unlink")}
            >
              <svg
                className="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                aria-hidden
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101"
                />
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M10.172 13.828a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1"
                />
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M4 4l16 16"
                />
              </svg>
            </ToolbarBtn>
          </div>
          <div className="relative min-h-0 flex-1">
            <div
              ref={editorRef}
              role="textbox"
              aria-multiline
              aria-label="תוכן המסמך"
              contentEditable={!busy && !uploading}
              suppressContentEditableWarning
              dir="rtl"
              onPaste={handlePaste}
              onInput={(e) => {
                onEditorInput(e);
                refreshMarks();
              }}
              onKeyUp={refreshMarks}
              onMouseUp={refreshMarks}
              className={`absolute inset-0 overflow-x-hidden overflow-y-auto px-3 py-2 outline-none ring-0 ring-offset-0 focus:outline-none focus:ring-0 focus:ring-offset-0 focus-visible:outline-none focus-visible:ring-0 focus-visible:ring-offset-0 ${DOC_BODY_CLASS}`}
            />
          </div>
        </div>
        {uploading ? (
          <p className="inline-flex shrink-0 items-center gap-2 text-xs text-surface-600">
            <Spinner size="sm" />
            מעבד הדבקה…
          </p>
        ) : null}
        {uploadError ? (
          <p className="shrink-0 text-xs text-danger">{uploadError}</p>
        ) : null}
        {error ? <p className="shrink-0 text-xs text-danger">{error}</p> : null}
      </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-surface-200 bg-white px-4 py-3 sm:px-6">
        {!initial && onImport ? (
          <button
            type="button"
            onClick={onImport}
            disabled={busy || uploading}
            className="inline-flex items-center rounded-control px-3 py-2 text-sm font-medium text-[#80397B] hover:bg-black/[0.03] disabled:opacity-50"
          >
            ייבוא מ-OneNote
          </button>
        ) : (
          <span />
        )}
        <Button
          variant="primary"
          size="sm"
          disabled={!canSave || deleting}
          onClick={handleSave}
        >
          {saveLabel}
        </Button>
      </div>
    </div>
  );
}
