import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import {
  HIGHLIGHT_CLASS,
  HIGHLIGHT_FOCUS_CLASS,
  HIGHLIGHT_SECTION_CLASSES,
  highlightClassForSection,
} from "../../qa/sanitize";
import type { RenderedPage } from "../../qa/runQa";
import type { SectionId } from "../../qa/types";

/** Desktop width the page is laid out at, then scaled to fit the pane. */
const PAGE_WIDTH = 1280;
const RENDER_TIMEOUT_MS = 20_000;

export type PreviewMark = { selector: string; section: SectionId };

export type PagePreviewHandle = {
  render: (srcdoc: string) => Promise<RenderedPage>;
  /** Mark every matching element with its section colour; clears previous marks first. */
  highlightAll: (marks: PreviewMark[]) => number;
  /** Scroll to one finding, keep other marks, and make this one the focused (stronger) mark. */
  highlight: (mark: PreviewMark) => boolean;
};

function clearHighlights(doc: Document) {
  doc.querySelectorAll(`.${HIGHLIGHT_CLASS}`).forEach((el) => {
    el.classList.remove(HIGHLIGHT_CLASS, HIGHLIGHT_FOCUS_CLASS, ...HIGHLIGHT_SECTION_CLASSES);
  });
}

function clearFocus(doc: Document) {
  doc.querySelectorAll(`.${HIGHLIGHT_FOCUS_CLASS}`).forEach((el) => {
    el.classList.remove(HIGHLIGHT_FOCUS_CLASS);
  });
}

function applyMark(doc: Document, mark: PreviewMark, focused = false): Element | null {
  let el: Element | null = null;
  try {
    el = doc.querySelector(mark.selector);
  } catch {
    el = null;
  }
  if (!el) return null;
  el.classList.remove(HIGHLIGHT_CLASS, HIGHLIGHT_FOCUS_CLASS, ...HIGHLIGHT_SECTION_CLASSES);
  for (const cls of highlightClassForSection(mark.section).split(/\s+/)) {
    el.classList.add(cls);
  }
  if (focused) el.classList.add(HIGHLIGHT_FOCUS_CLASS);
  return el;
}

/**
 * Sandboxed preview of the cleaned page copy. `allow-same-origin` without
 * `allow-scripts`: nothing on the page can run, and the tool can read
 * computed styles from it.
 */
export const PagePreviewFrame = forwardRef<PagePreviewHandle, { className?: string }>(function PagePreviewFrame(
  { className },
  ref,
) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [srcdoc, setSrcdoc] = useState<string>("");
  const [scale, setScale] = useState(0.4);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const pending = useRef<((p: RenderedPage) => void) | null>(null);
  const runId = useRef(0);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      setBox({ w, h: el.clientHeight });
      setScale(w > 0 ? w / PAGE_WIDTH : 0.4);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const finish = async () => {
    const frame = frameRef.current;
    const resolve = pending.current;
    if (!frame || !resolve) return;
    const doc = frame.contentDocument;
    if (!doc) return;
    try {
      await Promise.race([doc.fonts?.ready, new Promise((r) => setTimeout(r, 3000))]);
    } catch {
      // fonts API missing: continue
    }
    const sheets = Array.from(doc.querySelectorAll<HTMLLinkElement>("link[rel~='stylesheet']"));
    const failedStylesheets = sheets.filter((l) => !l.sheet).length;
    pending.current = null;
    resolve({ doc, failedStylesheets });
  };

  useImperativeHandle(ref, () => ({
    render(next: string) {
      return new Promise<RenderedPage>((resolve, reject) => {
        const timer = setTimeout(() => {
          if (pending.current) {
            const doc = frameRef.current?.contentDocument;
            pending.current = null;
            if (doc) resolve({ doc, failedStylesheets: doc.querySelectorAll("link[rel~='stylesheet']").length });
            else reject(new Error("התצוגה המקדימה לא נטענה."));
          }
        }, RENDER_TIMEOUT_MS);
        pending.current = (p) => {
          clearTimeout(timer);
          resolve(p);
        };
        // A unique tail so re-checking the same page still reloads the frame.
        runId.current += 1;
        setSrcdoc(`${next}\n<!-- qa run ${runId.current} -->`);
      });
    },
    highlightAll(marks: PreviewMark[]) {
      const doc = frameRef.current?.contentDocument;
      if (!doc) return 0;
      clearHighlights(doc);
      let n = 0;
      const seen = new Set<Element>();
      for (const mark of marks) {
        let el: Element | null = null;
        try {
          el = doc.querySelector(mark.selector);
        } catch {
          el = null;
        }
        if (!el || seen.has(el)) continue;
        seen.add(el);
        applyMark(doc, mark);
        n += 1;
      }
      return n;
    },
    highlight(mark: PreviewMark) {
      const doc = frameRef.current?.contentDocument;
      if (!doc) return false;
      clearFocus(doc);
      const el = applyMark(doc, mark, true);
      if (!el) return false;
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      return true;
    },
  }));

  return (
    <div ref={boxRef} className={`relative overflow-hidden bg-surface-50 ${className ?? ""}`}>
      {!srcdoc && (
        <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-surface-500">
          כאן תופיע תצוגה של העמוד הנבדק
        </div>
      )}
      <iframe
        ref={frameRef}
        title="תצוגה מקדימה של העמוד"
        sandbox="allow-same-origin"
        srcDoc={srcdoc}
        onLoad={() => void finish()}
        className="absolute right-0 top-0 origin-top-right border-0 bg-white"
        style={{
          width: PAGE_WIDTH,
          height: box.h > 0 ? box.h / scale : 2000,
          transform: `scale(${scale})`,
          visibility: srcdoc ? "visible" : "hidden",
        }}
      />
    </div>
  );
});
