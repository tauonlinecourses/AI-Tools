/**
 * Preserve-and-patch MBZ export from a Course Builder course that was imported from MBZ.
 */

import { extract, sha1Hex, vfsToMbz } from "@workspace/mbz-parser";
import { getCourseTree, listComponents } from "./api";
import { buildMbzExport } from "./mbzExportBuild";
import { downloadMbzArchive, getCourseMbzSource, listCourseMbzBindings } from "./mbzStorage";
import type { CourseMbzSource } from "./mbzTypes";
import type { Page, PageComponent } from "./types";

function fail(message: string): never {
  throw new Error(message);
}

function sanitizeFilename(title: string): string {
  const cleaned = title
    .trim()
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "")
    .replace(/\s+/g, "-")
    .slice(0, 80);
  return cleaned || "course";
}

function formatDateForFilename(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function downloadBytes(bytes: Uint8Array, filename: string): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export interface PreparedMbzExport {
  filename: string;
  /** What changed compared with the original file (Hebrew, one line each). */
  changes: string[];
  /** Edits that are not in the file (Hebrew, one line each). */
  warnings: string[];
  download: () => void;
}

const COMPONENT_REQUESTS_AT_ONCE = 8;

async function loadComponents(pages: Page[]): Promise<Map<string, PageComponent[]>> {
  const byPage = new Map<string, PageComponent[]>();
  for (let i = 0; i < pages.length; i += COMPONENT_REQUESTS_AT_ONCE) {
    const batch = pages.slice(i, i + COMPONENT_REQUESTS_AT_ONCE);
    const lists = await Promise.all(batch.map((page) => listComponents(page.id)));
    batch.forEach((page, at) => byPage.set(page.id, lists[at]!));
  }
  return byPage;
}

function needsOriginalFile(source: CourseMbzSource): boolean {
  const backend = source.storage_backend ?? "reupload";
  return (
    backend === "reupload" ||
    source.storage_path === "reupload" ||
    source.storage_path.startsWith("reupload")
  );
}

/** Open a file picker for the original .mbz used at import time. */
export function pickOriginalMbzFile(preferredName?: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".mbz,.zip,.tgz,application/zip,application/x-gzip";
    input.style.display = "none";
    const cleanup = () => {
      input.remove();
    };
    input.addEventListener("change", () => {
      const file = input.files?.[0] ?? null;
      cleanup();
      resolve(file);
    });
    // Cancel is not reliably detectable in all browsers; resolve null on window focus after delay.
    const onFocus = () => {
      window.removeEventListener("focus", onFocus);
      window.setTimeout(() => {
        if (!input.files?.length) {
          cleanup();
          resolve(null);
        }
      }, 400);
    };
    window.addEventListener("focus", onFocus);
    document.body.appendChild(input);
    if (preferredName) {
      input.title = preferredName;
    }
    input.click();
  });
}

async function loadOriginalArchiveBuffer(
  source: CourseMbzSource,
  originalFile?: File | null
): Promise<ArrayBuffer> {
  if (needsOriginalFile(source)) {
    if (!originalFile) {
      fail(
        `בחרו את קובץ ה-MBZ המקורי${source.source_filename ? ` (${source.source_filename})` : ""} כדי לייצא`
      );
    }
    const buffer = await originalFile.arrayBuffer();
    const sha1 = await sha1Hex(buffer);
    if (sha1 !== source.source_sha1) {
      fail(
        `הקובץ שנבחר אינו תואם לייבוא המקורי` +
          (source.source_filename ? ` (${source.source_filename})` : "") +
          `. בחרו את אותו קובץ MBZ ששימש בייבוא.`
      );
    }
    return buffer;
  }
  return downloadMbzArchive(source);
}

/**
 * Build the updated .mbz from the current course and the original file, ready to download.
 * For `reupload` sources (default), pass the original File from a picker.
 */
export async function prepareCourseMbzExport(
  courseId: string,
  originalFile?: File | null
): Promise<PreparedMbzExport> {
  const source = await getCourseMbzSource(courseId);
  if (!source) {
    fail("לקורס זה אין מקור MBZ — ייצוא MBZ זמין רק לקורסים שיובאו מקובץ MBZ");
  }

  const buffer = await loadOriginalArchiveBuffer(source, originalFile);
  const [bindings, tree] = await Promise.all([
    listCourseMbzBindings(courseId),
    getCourseTree(courseId),
  ]);
  const componentsByPage = await loadComponents(tree.pages);
  const { vfs: original } = await extract(buffer);

  const { vfs, changes, warnings } = buildMbzExport({
    vfs: original,
    bindings,
    tree,
    componentsByPage,
  });
  const bytes = vfsToMbz(vfs, { format: source.archive_kind });
  const filename = `${sanitizeFilename(tree.course.title)}-${formatDateForFilename(new Date())}.mbz`;
  return { filename, changes, warnings, download: () => downloadBytes(bytes, filename) };
}
