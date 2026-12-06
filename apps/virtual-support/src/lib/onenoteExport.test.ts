import { describe, expect, it } from "vitest";
import {
  findPageStarts,
  oneNoteTimestamp,
  parseOneNoteDate,
  parseOneNoteTime,
} from "./onenoteImport";
import {
  addMissingContentTypes,
  applyRtlToDocumentXml,
  buildDocxBlob,
  buildExportHtml,
  buildHtmlBlob,
  exportFilename,
  formatOneNoteDate,
  formatOneNoteTime,
  orderDocumentsForExport,
  wrapExportHtmlDocument,
} from "./onenoteExport";
import type { Document, Folder } from "./types";

describe("formatOneNoteDate / formatOneNoteTime", () => {
  it("round-trips through the import parsers", () => {
    // Local noon on a known weekday (Sunday).
    const date = new Date(2025, 2, 30, 12, 3); // 30 Mar 2025
    const dateLine = formatOneNoteDate(date);
    const timeLine = formatOneNoteTime(date);

    expect(parseOneNoteDate(dateLine)).toEqual({
      year: 2025,
      month: 2,
      day: 30,
    });
    expect(parseOneNoteTime(timeLine)).toEqual({ hours: 12, minutes: 3 });
    expect(oneNoteTimestamp(dateLine, timeLine)).not.toBeNull();
  });

  it("formats time without leading zero on hours", () => {
    expect(formatOneNoteTime(new Date(2025, 0, 1, 8, 39))).toBe("8:39");
  });
});

/** Top-level `<p>` text contents (Node-safe; no DOMParser). */
function paragraphTexts(html: string): string[] {
  return [...html.matchAll(/<p(?:\s[^>]*)?>([\s\S]*?)<\/p>/gi)].map((m) =>
    m[1]!
      .replace(/<[^>]+>/g, "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, "&")
  );
}

describe("buildExportHtml", () => {
  it("emits title + date + time headers that findPageStarts recognizes", () => {
    const html = buildExportHtml([
      {
        title: "שיתוף הקלטה",
        body: "<p>תוכן ראשון</p>",
        updatedAt: new Date(2025, 2, 30, 12, 3).toISOString(),
      },
      {
        title: "גישה להקלטות",
        body: "<p>תוכן שני</p>",
        updatedAt: new Date(2026, 5, 16, 8, 39).toISOString(),
      },
    ]);

    const texts = paragraphTexts(html);
    expect(findPageStarts(texts)).toEqual([
      { titleIndex: 0, dateIndex: 1 },
      { titleIndex: 4, dateIndex: 5 },
    ]);
    expect(texts[0]).toBe("שיתוף הקלטה");
    expect(texts[4]).toBe("גישה להקלטות");
  });

  it("escapes HTML in titles", () => {
    const html = buildExportHtml([
      {
        title: 'A <B> & "C"',
        body: "",
        updatedAt: new Date(2025, 0, 1, 10, 0).toISOString(),
      },
    ]);
    expect(html).toContain("A &lt;B&gt; &amp; &quot;C&quot;");
  });
});

describe("applyRtlToDocumentXml", () => {
  it("adds bidi to every paragraph, in schema order", () => {
    const xml =
      '<w:body><w:p><w:pPr><w:spacing w:lineRule="auto"/></w:pPr></w:p>' +
      "<w:p><w:r><w:t>x</w:t></w:r></w:p></w:body>";
    const out = applyRtlToDocumentXml(xml);
    expect(out).toContain('<w:pPr><w:bidi/><w:spacing w:lineRule="auto"/></w:pPr>');
    expect(out).toContain("<w:p><w:pPr><w:bidi/></w:pPr><w:r>");
  });

  it("marks Hebrew runs rtl and mirrors bold/size to complex script", () => {
    const xml =
      '<w:p><w:r><w:rPr><w:b/><w:sz w:val="28"/></w:rPr><w:t xml:space="preserve">שלום</w:t></w:r>' +
      "<w:r><w:rPr/><w:t>MOODLE</w:t></w:r></w:p>";
    const out = applyRtlToDocumentXml(xml);
    expect(out).toContain(
      '<w:rPr><w:b/><w:bCs/><w:sz w:val="28"/><w:szCs w:val="28"/><w:rtl/></w:rPr>'
    );
    // Latin-only run is left alone.
    expect(out).toContain("<w:r><w:rPr/><w:t>MOODLE</w:t></w:r>");
  });

  it("does not match <w:pPr>/<w:rPr> as paragraphs or runs, and is idempotent", () => {
    const xml = "<w:p><w:pPr><w:rPr><w:b/></w:rPr></w:pPr><w:r><w:t>א</w:t></w:r></w:p>";
    const once = applyRtlToDocumentXml(xml);
    expect(applyRtlToDocumentXml(once)).toBe(once);
    expect(once.match(/<w:bidi\/>/g)).toHaveLength(1);
  });

  it("makes tables right-to-left", () => {
    const out = applyRtlToDocumentXml('<w:tbl><w:tblPr><w:tblW w:w="0"/></w:tblPr></w:tbl>');
    expect(out).toContain('<w:tblPr><w:bidiVisual/><w:tblW w:w="0"/></w:tblPr>');
  });
});

describe("addMissingContentTypes", () => {
  const types =
    '<Types xmlns="x"><Default Extension="png" ContentType="image/png"/>' +
    '<Override PartName="/word/document.xml" ContentType="y"/></Types>';

  it("declares gif (and other image types) found in the package, before Overrides", () => {
    const out = addMissingContentTypes(types, [
      "word/media/a.png",
      "word/media/b.gif",
      "word/media/c.GIF",
      "word/media/d.webp",
    ]);
    expect(out).toBe(
      '<Types xmlns="x"><Default Extension="gif" ContentType="image/gif"/>' +
        '<Default Extension="webp" ContentType="image/webp"/>' +
        '<Default Extension="png" ContentType="image/png"/>' +
        '<Override PartName="/word/document.xml" ContentType="y"/></Types>'
    );
  });

  it("leaves the file unchanged when nothing is missing", () => {
    expect(addMissingContentTypes(types, ["word/media/a.png", "word/document.xml"])).toBe(types);
  });
});

describe("orderDocumentsForExport", () => {
  const folders: Folder[] = [
    {
      id: "f1",
      name: "א",
      position: 0,
      createdAt: "2025-01-01T00:00:00.000Z",
      updatedAt: "2025-01-01T00:00:00.000Z",
    },
    {
      id: "f2",
      name: "ב",
      position: 1,
      createdAt: "2025-01-01T00:00:00.000Z",
      updatedAt: "2025-01-01T00:00:00.000Z",
    },
  ];

  function doc(
    id: string,
    folderId: string | null,
    position: number
  ): Document {
    return {
      id,
      folderId,
      title: id,
      body: "",
      position,
      contentHash: null,
      createdAt: `2025-01-0${position + 1}T00:00:00.000Z`,
      updatedAt: "2025-01-01T00:00:00.000Z",
    };
  }

  it("orders by folder then position; unfiled last", () => {
    const documents = [
      doc("u1", null, 0),
      doc("b2", "f2", 1),
      doc("a1", "f1", 1),
      doc("a0", "f1", 0),
      doc("b1", "f2", 0),
    ];
    const ordered = orderDocumentsForExport(
      new Set(["u1", "b2", "a1", "a0", "b1"]),
      folders,
      documents
    );
    expect(ordered.map((d) => d.id)).toEqual(["a0", "a1", "b1", "b2", "u1"]);
  });
});

describe("exportFilename", () => {
  it("uses local YYYY-MM-DD and the chosen format extension", () => {
    const when = new Date(2026, 2, 2);
    expect(exportFilename(when)).toBe("Virtual-TAU-export-2026-03-02.docx");
    expect(exportFilename(when, "docx")).toBe("Virtual-TAU-export-2026-03-02.docx");
    expect(exportFilename(when, "html")).toBe("Virtual-TAU-export-2026-03-02.html");
  });
});

describe("wrapExportHtmlDocument / buildHtmlBlob", () => {
  it("wraps body HTML as a Hebrew RTL document", () => {
    const doc = wrapExportHtmlDocument("<p>שלום</p>");
    expect(doc).toContain("<!DOCTYPE html>");
    expect(doc).toContain('lang="he"');
    expect(doc).toContain('dir="rtl"');
    expect(doc).toContain("<p>שלום</p>");
  });

  it("builds a standalone .html blob with rich content and page markers", async () => {
    const richBody =
      "<h1>כותרת ראשית</h1>" +
      "<p>טקסט עם <strong>מודגש</strong>.</p>" +
      '<p>קישור: <a href="https://example.com">לחץ כאן</a></p>';

    const { blob, imagesFailed } = await buildHtmlBlob([
      {
        title: "עמוד מעוצב",
        body: richBody,
        updatedAt: new Date(2025, 2, 30, 12, 3).toISOString(),
      },
      {
        title: "עמוד שני",
        body: "<p>תוכן פשוט</p>",
        updatedAt: new Date(2026, 5, 16, 8, 39).toISOString(),
      },
    ]);

    expect(imagesFailed).toBe(0);
    expect(blob.type).toContain("text/html");
    const html = await blob.text();
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain('dir="rtl"');
    expect(html).toContain("עמוד מעוצב");
    expect(html).toContain("עמוד שני");
    expect(html).toContain("<h1>");
    expect(html).toContain("<strong>");
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain("תוכן פשוט");

    const texts = paragraphTexts(html);
    expect(findPageStarts(texts).length).toBe(2);
  });
});

describe("buildDocxBlob with editor formatting", () => {
  const richBody =
    "<h1>כותרת ראשית</h1>" +
    "<h2>כותרת משנה</h2>" +
    "<p>טקסט עם <strong>מודגש</strong> ו<em>נטוי</em> ו<u>קו תחתון</u>.</p>" +
    '<p>קישור: <a href="https://example.com" target="_blank" rel="noopener noreferrer">לחץ כאן</a></p>' +
    "<ul><li>פריט א</li><li>פריט ב</li></ul>" +
    "<ol><li>שלב 1</li><li>שלב 2</li></ol>";

  it("keeps rich formatting in export HTML and OneNote page markers", () => {
    const when1 = new Date(2025, 2, 30, 12, 3);
    const when2 = new Date(2026, 5, 16, 8, 39);
    const html = buildExportHtml([
      {
        title: "עמוד מעוצב",
        body: richBody,
        updatedAt: when1.toISOString(),
      },
      {
        title: "עמוד שני",
        body: "<p>תוכן פשוט</p>",
        updatedAt: when2.toISOString(),
      },
    ]);

    expect(html).toContain("<h1>");
    expect(html).toContain("<h2>");
    expect(html).toContain("<strong>");
    expect(html).toContain("<em>");
    expect(html).toContain("<u>");
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain("<ul>");
    expect(html).toContain("<ol>");
    expect(html).toContain("כותרת ראשית");

    const texts = paragraphTexts(html);
    const starts = findPageStarts(texts);
    expect(starts.length).toBe(2);
    expect(texts[starts[0]!.titleIndex!]).toBe("עמוד מעוצב");
    expect(texts[starts[1]!.titleIndex!]).toBe("עמוד שני");
    expect(parseOneNoteDate(texts[starts[0]!.dateIndex]!)).not.toBeNull();
    expect(parseOneNoteTime(texts[starts[0]!.dateIndex + 1]!)).not.toBeNull();
  });

  it("builds a real .docx that contains rich content and re-imports with mammoth", async () => {
    const { blob, imagesFailed } = await buildDocxBlob([
      {
        title: "עמוד מעוצב",
        body: richBody,
        updatedAt: new Date(2025, 2, 30, 12, 3).toISOString(),
      },
      {
        title: "עמוד שני",
        body: "<p>תוכן פשוט</p>",
        updatedAt: new Date(2026, 5, 16, 8, 39).toISOString(),
      },
    ]);

    expect(imagesFailed).toBe(0);
    expect(blob.size).toBeGreaterThan(1000);

    const arrayBuffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    // ZIP / OOXML magic
    expect(String.fromCharCode(bytes[0]!, bytes[1]!)).toBe("PK");

    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(arrayBuffer);
    const docXml = await zip.file("word/document.xml")!.async("string");
    expect(docXml).toContain("עמוד מעוצב");
    expect(docXml).toContain("עמוד שני");
    expect(docXml).toContain("כותרת ראשית");
    expect(docXml).toContain("כותרת משנה");
    expect(docXml).toContain("מודגש");
    expect(docXml).toMatch(/example\.com|לחץ כאן/);
    expect(docXml).toContain("פריט א");
    expect(docXml).toContain("שלב 1");
    expect(docXml).toContain("תוכן פשוט");
    // RTL / complex-script patches applied for Hebrew.
    expect(docXml).toContain("<w:bidi");
    expect(docXml).toMatch(/<w:b\b|<w:bCs\b/);

    const { default: mammoth } = await import("mammoth");
    const result = await mammoth.convertToHtml({
      buffer: Buffer.from(arrayBuffer),
    });
    const html = result.value;
    expect(html).toContain("עמוד מעוצב");
    expect(html).toContain("עמוד שני");
    expect(html).toMatch(/כותרת ראשית/);
    expect(html).toMatch(/מודגש/);
    expect(html).toMatch(/example\.com|לחץ כאן/);

    const plainBlocks = [
      ...html.matchAll(/<(?:p|h[1-6])(?:\s[^>]*)?>([\s\S]*?)<\/(?:p|h[1-6])>/gi),
    ].map((m) =>
      m[1]!
        .replace(/<[^>]+>/g, "")
        .replace(/&nbsp;/g, " ")
        .trim()
    );
    expect(findPageStarts(plainBlocks).length).toBeGreaterThanOrEqual(2);
  }, 30_000);
});
