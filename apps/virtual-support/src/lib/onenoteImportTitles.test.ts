// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import {
  MAX_IMPORT_TITLE_CHARS,
  shortenTitle,
  splitOneNoteHtml,
} from "./onenoteImport";

describe("shortenTitle", () => {
  it("leaves titles at or under the limit unchanged", () => {
    const exact = "א".repeat(MAX_IMPORT_TITLE_CHARS);
    expect(shortenTitle("מדפסות")).toBe("מדפסות");
    expect(shortenTitle(exact)).toBe(exact);
  });

  it("cuts longer titles to the limit, ending with …", () => {
    const short = shortenTitle("א".repeat(MAX_IMPORT_TITLE_CHARS + 100));
    expect(Array.from(short)).toHaveLength(MAX_IMPORT_TITLE_CHARS);
    expect(short.endsWith("…")).toBe(true);
  });
});

describe("splitOneNoteHtml with a long title paragraph", () => {
  const long = "ב".repeat(400);
  const html =
    "<p>כותרת ראשונה</p><p>יום ראשון 30 מרץ 2025</p><p>12:03</p><p>גוף 1</p>" +
    `<p>${long}</p><p>יום שני 31 מרץ 2025</p><p>13:00</p><p>גוף 2</p>`;

  it("keeps normal titles out of the body", () => {
    const [first] = splitOneNoteHtml(html);
    expect(first!.title).toBe("כותרת ראשונה");
    expect(first!.html).toBe("<p>גוף 1</p>");
  });

  it("shortens the title and keeps the full paragraph in the body", () => {
    const [, second] = splitOneNoteHtml(html);
    expect(Array.from(second!.title)).toHaveLength(MAX_IMPORT_TITLE_CHARS);
    expect(second!.title.endsWith("…")).toBe(true);
    expect(second!.html).toBe(`<p>${long}</p><p>גוף 2</p>`);
  });
});
