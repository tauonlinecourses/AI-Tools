// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { sanitizeDocHtml, textAlignOf } from "./docHtml";
import { applyTextAlign, blocksInRange, textAlignAt } from "./editorAlign";
import { applyRtlToDocumentXml, buildDocxBlob } from "./onenoteExport";

describe("textAlignOf", () => {
  it("reads left/right from style or the align attribute", () => {
    expect(textAlignOf("text-align: left")).toBe("left");
    expect(textAlignOf("color: red; TEXT-ALIGN:RIGHT;")).toBe("right");
    expect(textAlignOf("", "left")).toBe("left");
  });

  it("ignores other values and look-alike properties", () => {
    expect(textAlignOf("text-align: center")).toBeNull();
    expect(textAlignOf("text-align: justify")).toBeNull();
    expect(textAlignOf("text-align-last: left")).toBeNull();
    expect(textAlignOf("")).toBeNull();
  });
});

describe("sanitizeDocHtml alignment", () => {
  it("keeps left/right on paragraphs, headings and list items", () => {
    const out = sanitizeDocHtml(
      '<p style="text-align: left">א</p><h2 style="text-align:right">ב</h2>' +
        '<ul><li style="text-align: left">ג</li></ul>'
    );
    expect(out).toBe(
      '<p style="text-align: left">א</p><h2 style="text-align: right">ב</h2>' +
        '<ul><li style="text-align: left">ג</li></ul>'
    );
  });

  it("turns the old align attribute into the same style", () => {
    expect(sanitizeDocHtml('<p align="left">א</p>')).toBe(
      '<p style="text-align: left">א</p>'
    );
  });

  it("drops every other style, even next to text-align", () => {
    const out = sanitizeDocHtml(
      '<p style="color: red; background: url(https://x.test/a.png); text-align: left">א</p>'
    );
    expect(out).toBe('<p style="text-align: left">א</p>');
  });

  it("drops center/justify and alignment on inline elements", () => {
    expect(sanitizeDocHtml('<p style="text-align: center">א</p>')).toBe("<p>א</p>");
    expect(
      sanitizeDocHtml('<p><strong style="text-align: left">א</strong></p>')
    ).toBe("<p><strong>א</strong></p>");
  });

  it("keeps alignment next to the automatic English direction", () => {
    expect(sanitizeDocHtml('<p style="text-align: right">Zoom</p>')).toBe(
      '<p dir="ltr" style="text-align: right">Zoom</p>'
    );
  });
});

describe("editor alignment helpers", () => {
  function editor(html: string): HTMLElement {
    const root = document.createElement("div");
    root.innerHTML = html;
    document.body.replaceChildren(root);
    return root;
  }

  it("aligns the block around a collapsed cursor", () => {
    const root = editor("<p>א</p><p>ב</p>");
    const range = document.createRange();
    range.setStart(root.children[1]!.firstChild!, 0);
    const blocks = blocksInRange(root, range);
    expect(blocks).toEqual([root.children[1]]);
    applyTextAlign(blocks, "left");
    expect(root.innerHTML).toBe('<p>א</p><p style="text-align: left;">ב</p>');
  });

  it("aligns every block in a selection, innermost only", () => {
    const root = editor("<p>א</p><ul><li>ב</li><li>ג</li></ul><p>ד</p>");
    const range = document.createRange();
    range.setStart(root.firstChild!.firstChild!, 0);
    range.setEnd(root.querySelectorAll("li")[1]!.firstChild!, 1);
    const tags = blocksInRange(root, range).map((b) => b.tagName);
    expect(tags).toEqual(["P", "LI", "LI"]);
  });

  it("reads alignment from the block or its list item", () => {
    const root = editor('<ul><li style="text-align: left"><p>א</p></li></ul><p>ב</p>');
    expect(textAlignAt(root.querySelector("li p")!.firstChild, root)).toBe("left");
    expect(textAlignAt(root.lastElementChild!.firstChild, root)).toBeNull();
  });

  it("finds nothing for text with no paragraph around it", () => {
    const root = editor("טקסט");
    const range = document.createRange();
    range.setStart(root.firstChild!, 0);
    expect(blocksInRange(root, range)).toEqual([]);
  });
});

describe("Word export alignment", () => {
  it("maps left/right to end/start in right-to-left paragraphs", () => {
    const xml =
      '<w:p><w:pPr><w:jc w:val="left"/></w:pPr></w:p>' +
      '<w:p><w:pPr><w:jc w:val="right"/></w:pPr></w:p>' +
      '<w:p><w:pPr><w:jc w:val="center"/></w:pPr></w:p>';
    const out = applyRtlToDocumentXml(xml);
    expect(out).toContain('<w:jc w:val="end"/>');
    expect(out).toContain('<w:jc w:val="start"/>');
    expect(out).toContain('<w:jc w:val="center"/>');
    expect(applyRtlToDocumentXml(out)).toBe(out);
  });

  it("writes the editor's alignment into a real .docx", async () => {
    const { blob } = await buildDocxBlob([
      {
        title: "עמוד",
        body: '<p style="text-align: left">שמאל</p><p style="text-align: right">ימין</p><p>רגיל</p>',
        updatedAt: new Date(2025, 2, 30, 12, 3).toISOString(),
      },
    ]);
    const { default: JSZip } = await import("jszip");
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const xml = await zip.file("word/document.xml")!.async("string");
    const jcOf = (text: string) => {
      const para = [...xml.matchAll(/<w:p\b[\s\S]*?<\/w:p>/g)]
        .map((m) => m[0])
        .find((p) => p.includes(`>${text}<`));
      return para?.match(/<w:jc w:val="([a-z]+)"/)?.[1] ?? null;
    };
    expect(jcOf("שמאל")).toBe("end");
    expect(jcOf("ימין")).toBe("start");
    expect(jcOf("רגיל")).toBeNull();
  });
});
