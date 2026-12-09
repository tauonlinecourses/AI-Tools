/**
 * Turn a OneNote section exported to Word (.docx) into separate pages.
 *
 * OneNote writes every page of the section one after another, with no page
 * breaks. Each page starts with three paragraphs:
 *   1. the page title
 *   2. the date it was last edited (Hebrew or English, e.g.
 *      "יום ראשון 30 מרץ 2025" / "Sunday, October 18, 2026")
 *   3. the time ("12:03" / "11:04 AM")
 * A date line directly followed by a time line marks a new page; the line
 * before them is its title.
 */

export interface OneNotePage {
  title: string;
  /** Page content as HTML (images inline as data: URIs, not yet sanitized). */
  html: string;
  /** "Last edited" from OneNote, ISO string; null if the date did not parse. */
  updatedAt: string | null;
  /** Images in the page. */
  imageCount: number;
  /** The page had a table (it is flattened into paragraphs on import). */
  hasTable: boolean;
}

const EN_MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

const HE_MONTHS: Record<string, number> = {
  ינואר: 0,
  פברואר: 1,
  מרץ: 2,
  מרס: 2,
  אפריל: 3,
  מאי: 4,
  יוני: 5,
  יולי: 6,
  אוגוסט: 7,
  ספטמבר: 8,
  אוקטובר: 9,
  נובמבר: 10,
  דצמבר: 11,
};

function monthIndex(name: string): number | null {
  const lower = name.toLowerCase();
  const en = EN_MONTHS.findIndex(
    (m) => m === lower || (lower.length >= 3 && m.startsWith(lower))
  );
  if (en >= 0) return en;
  // Hebrew dates may write the month with a "ב" prefix ("30 במרץ 2025").
  const he = HE_MONTHS[name] ?? HE_MONTHS[name.replace(/^ב/, "")];
  return he ?? null;
}

function clean(text: string): string {
  // Drop bidi marks OneNote/Word put around dates; collapse spaces.
  return text
    .replace(/[‎‏‪-‮⁦-⁩]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Year/month/day of a OneNote date line, or null if the line is not a date. */
export function parseOneNoteDate(
  line: string
): { year: number; month: number; day: number } | null {
  let text = clean(line);
  // Optional weekday: "Sunday," / "יום ראשון" / "יום א'".
  text = text
    .replace(/^(יום\s+\S+|[A-Za-z]+day)\s*,?\s*/i, "")
    .replace(/,/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  let day: number;
  let monthName: string;
  let year: number;
  // "October 18 2026"
  let m = /^([A-Za-z]+)\.? (\d{1,2}) (\d{4})$/.exec(text);
  if (m) {
    monthName = m[1]!;
    day = Number(m[2]);
    year = Number(m[3]);
  } else {
    // "18 October 2026" / "30 מרץ 2025" / "30 במרץ 2025"
    m = /^(\d{1,2}) (\S+?)\.? (\d{4})$/.exec(text);
    if (!m) return null;
    day = Number(m[1]);
    monthName = m[2]!;
    year = Number(m[3]);
  }
  const month = monthIndex(monthName);
  if (month === null || day < 1 || day > 31 || year < 1990) return null;
  return { year, month, day };
}

/** Hours/minutes of a OneNote time line, or null if the line is not a time. */
export function parseOneNoteTime(
  line: string
): { hours: number; minutes: number } | null {
  const text = clean(line);
  const m =
    /^(\d{1,2}):(\d{2})(?: ?(AM|PM|A\.M\.|P\.M\.|לפנה["״'׳]?צ|אחה["״'׳]?צ))?$/i.exec(
      text
    );
  if (!m) return null;
  let hours = Number(m[1]);
  const minutes = Number(m[2]);
  const suffix = (m[3] ?? "").toLowerCase();
  const pm = suffix.startsWith("p") || suffix.startsWith("אחה");
  const am = suffix.startsWith("a") || suffix.startsWith("לפנה");
  if (pm && hours < 12) hours += 12;
  if (am && hours === 12) hours = 0;
  if (hours > 23 || minutes > 59) return null;
  return { hours, minutes };
}

/**
 * Indexes of the title line of each page, given the text of every top-level
 * block in order. A date line followed by a time line starts a page; its
 * title is the block before the date (missing for an untitled first page).
 */
export function findPageStarts(
  blockTexts: string[]
): Array<{ titleIndex: number | null; dateIndex: number }> {
  const starts: Array<{ titleIndex: number | null; dateIndex: number }> = [];
  for (let i = 0; i + 1 < blockTexts.length; i += 1) {
    if (!parseOneNoteDate(blockTexts[i]!)) continue;
    if (!parseOneNoteTime(blockTexts[i + 1]!)) continue;
    const prevEnd = starts.length ? starts[starts.length - 1]!.dateIndex + 2 : 0;
    const titleIndex = i - 1 >= prevEnd ? i - 1 : null;
    starts.push({ titleIndex, dateIndex: i });
    i += 1;
  }
  return starts;
}

/** Local date + time → ISO string (the export has no time zone). */
export function oneNoteTimestamp(dateLine: string, timeLine: string): string | null {
  const d = parseOneNoteDate(dateLine);
  const t = parseOneNoteTime(timeLine);
  if (!d || !t) return null;
  const date = new Date(d.year, d.month, d.day, t.hours, t.minutes);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Same as MAX_TITLE_CHARS in server/dataHandler.ts; longer titles are refused. */
export const MAX_IMPORT_TITLE_CHARS = 300;

/** Cut a title to MAX_IMPORT_TITLE_CHARS, ending with "…" when shortened. */
export function shortenTitle(title: string): string {
  const chars = Array.from(title); // by code point, so no half emoji
  if (chars.length <= MAX_IMPORT_TITLE_CHARS) return title;
  return `${chars.slice(0, MAX_IMPORT_TITLE_CHARS - 1).join("").trimEnd()}…`;
}

/** Split mammoth's HTML for a whole section into pages (browser only). */
export function splitOneNoteHtml(html: string): OneNotePage[] {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild;
  if (!root) return [];
  const blocks = Array.from(root.children);
  const texts = blocks.map((b) => b.textContent ?? "");
  const starts = findPageStarts(texts);

  return starts.map((start, n) => {
    const bodyFrom = start.dateIndex + 2;
    const next = starts[n + 1];
    const bodyTo = next ? next.titleIndex ?? next.dateIndex : blocks.length;
    const body = blocks.slice(bodyFrom, bodyTo);
    const fullTitle =
      start.titleIndex !== null ? clean(texts[start.titleIndex]!) : "";
    const title = shortenTitle(fullTitle);
    if (title !== fullTitle) {
      // Not a real title (often the last paragraph of the page before, when
      // this page had none). Keep the whole paragraph as the body's first
      // block so no text is lost.
      body.unshift(blocks[start.titleIndex!]!);
    }
    return {
      title: title || "ללא כותרת",
      html: body.map((b) => b.outerHTML).join(""),
      updatedAt: oneNoteTimestamp(
        texts[start.dateIndex]!,
        texts[start.dateIndex + 1]!
      ),
      imageCount: body.reduce((sum, b) => sum + b.querySelectorAll("img").length, 0),
      hasTable: body.some((b) => b.matches("table") || b.querySelector("table") !== null),
    };
  });
}

/** Read a .docx exported from a OneNote section and split it into pages. */
export async function readOneNoteDocx(file: File): Promise<OneNotePage[]> {
  const { default: mammoth } = await import("mammoth");
  const arrayBuffer = await file.arrayBuffer();
  const result = await mammoth.convertToHtml({ arrayBuffer });
  return splitOneNoteHtml(result.value);
}
