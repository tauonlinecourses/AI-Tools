import { describe, expect, it } from "vitest";
import {
  CHUNK_OVERLAP,
  CHUNK_SIZE,
  chunkDocument,
  chunkIndexHash,
  chunkPlainText,
  documentContentHash,
  htmlToPlainText,
  stripChunkTitle,
} from "./docPlainText";

/** A paragraph of roughly `n` chars made of whole Hebrew words. */
function para(label: string, n: number): string {
  const words: string[] = [];
  while (words.join(" ").length < n) words.push(`${label}מילה${words.length}`);
  return words.join(" ");
}

describe("htmlToPlainText", () => {
  it("returns empty text for empty or whitespace HTML", () => {
    expect(htmlToPlainText("")).toBe("");
    expect(htmlToPlainText("   \n ")).toBe("");
  });

  it("turns block ends and <br> into line breaks", () => {
    expect(htmlToPlainText("<p>א</p><p>ב</p>")).toBe("א\nב");
    expect(htmlToPlainText("<h2>כותרת</h2><ul><li>אחד</li><li>שניים</li></ul>")).toBe(
      "כותרת\nאחד\nשניים"
    );
    expect(htmlToPlainText("שורה<br>שורה<br/>שורה")).toBe("שורה\nשורה\nשורה");
  });

  it("keeps an empty editor line as a paragraph break", () => {
    expect(htmlToPlainText("<div>א</div><div><br></div><div>ב</div>")).toBe("א\n\nב");
  });

  it("drops script and style blocks entirely", () => {
    expect(
      htmlToPlainText("<style>p{color:red}</style><p>טקסט</p><script>alert(1)</script>")
    ).toBe("טקסט");
  });

  it("keeps image alt text so screenshots stay searchable", () => {
    expect(htmlToPlainText('<p>ראו <img src="x.png" alt="מסך התחברות"> כאן</p>')).toBe(
      "ראו מסך התחברות כאן"
    );
  });

  it("decodes the common entities", () => {
    expect(htmlToPlainText("a&nbsp;&amp;&nbsp;b &lt;tag&gt; &quot;x&quot; &#39;y&#39;")).toBe(
      "a & b <tag> \"x\" 'y'"
    );
  });

  it("keeps table cells apart and puts each row on its own line", () => {
    expect(
      htmlToPlainText(
        "<table><tr><th>שם</th><th>טלפון</th></tr><tr><td>דנה</td><td>123</td></tr></table>"
      )
    ).toBe("שם | טלפון\nדנה | 123");
  });

  it("handles empty cells and block content inside cells", () => {
    expect(
      htmlToPlainText("<table><tr><td></td><td><p>א</p></td><td>ב</td><td></td></tr></table>")
    ).toBe("א\nב");
    expect(htmlToPlainText("<table><tr><td>א</td><td></td><td>ב</td></tr></table>")).toBe(
      "א | ב"
    );
  });

  it("leaves a typed pipe character alone", () => {
    expect(htmlToPlainText("<p>a | b</p>")).toBe("a | b");
  });

  it("collapses extra spaces and blank lines", () => {
    expect(htmlToPlainText("<p>א    ב</p>\n\n\n\n<p>ג</p>")).toBe("א ב\n\nג");
  });
});

describe("chunkPlainText", () => {
  it("returns no chunks for empty text", () => {
    expect(chunkPlainText("")).toEqual([]);
    expect(chunkPlainText(" \n\n ")).toEqual([]);
  });

  it("keeps short text as a single chunk", () => {
    expect(chunkPlainText("כותרת\n\nפסקה קצרה")).toEqual(["כותרת\n\nפסקה קצרה"]);
  });

  it("packs paragraphs together up to the chunk size", () => {
    const a = para("א", 500);
    const b = para("ב", 500);
    expect(chunkPlainText(`${a}\n\n${b}`)).toEqual([`${a}\n\n${b}`]);
  });

  it("starts a new chunk at a paragraph boundary, with overlap from the previous one", () => {
    const a = para("א", 800);
    const b = para("ב", 800);
    const chunks = chunkPlainText(`${a}\n\n${b}`);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toBe(a);
    // The second chunk repeats the last words of the first, then the new paragraph.
    const [overlap, rest] = chunks[1]!.split("\n\n");
    expect(rest).toBe(b);
    expect(overlap!.length).toBeGreaterThan(0);
    expect(overlap!.length).toBeLessThanOrEqual(CHUNK_OVERLAP);
    expect(a.endsWith(` ${overlap}`)).toBe(true);
  });

  it("splits a line longer than the chunk size between words, with overlap", () => {
    const long = para("א", CHUNK_SIZE * 2.5);
    const words = new Set(long.split(" "));
    const chunks = chunkPlainText(long);
    expect(chunks.length).toBeGreaterThanOrEqual(3);
    for (const chunk of chunks) {
      for (const word of chunk.split(" ")) expect(words.has(word)).toBe(true);
    }
    const firstWords = chunks[1]!.split(" ").slice(0, 3).join(" ");
    // Overlap: the next chunk starts with words from the end of the previous one.
    expect(chunks[0]!.slice(-CHUNK_OVERLAP)).toContain(firstWords);
  });

  it("breaks editor pages (one line per block) between lines, not mid-sentence", () => {
    const lines = Array.from(
      { length: 30 },
      (_, i) => `שלב ${i}: לחצו על הכפתור המתאים במסך ההגדרות ואז שמרו את השינויים בטופס`
    );
    const text = htmlToPlainText(lines.map((l) => `<div>${l}</div>`).join(""));
    const chunks = chunkPlainText(text);
    expect(chunks.length).toBeGreaterThan(1);
    const known = new Set(lines);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(CHUNK_SIZE);
      for (const line of chunk.split("\n")) expect(known.has(line)).toBe(true);
    }
    // Overlap: each chunk after the first repeats the last whole lines of the one before.
    for (let i = 1; i < chunks.length; i += 1) {
      const prevLines = chunks[i - 1]!.split("\n");
      const lines = chunks[i]!.split("\n");
      expect(lines).toContain(prevLines[prevLines.length - 1]!);
      expect(chunks[i - 1]!.endsWith(lines[0]!)).toBe(false); // starts earlier than the last line
      expect(chunks[i - 1]!.slice(-CHUNK_OVERLAP)).toContain(lines[0]!);
    }
  });

  it("hard-cuts only a word longer than a chunk", () => {
    const chunks = chunkPlainText("א".repeat(CHUNK_SIZE * 2));
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.join("").replace(/\s/g, "").length).toBeGreaterThanOrEqual(CHUNK_SIZE * 2);
  });

  it("never produces a chunk longer than the chunk size", () => {
    const text = [
      para("א", 300),
      para("ב", 3000),
      para("ג", 1100),
      para("ד", 50),
      para("ה", 1250),
    ].join("\n\n");
    for (const chunk of chunkPlainText(text)) {
      expect(chunk.length).toBeLessThanOrEqual(CHUNK_SIZE);
    }
  });

  it("loses no text: every paragraph appears in some chunk", () => {
    const paragraphs = [para("א", 400), para("ב", 900), para("ג", 700), para("ד", 200)];
    const chunks = chunkPlainText(paragraphs.join("\n\n"));
    for (const p of paragraphs) {
      expect(chunks.some((c) => c.includes(p))).toBe(true);
    }
  });
});

describe("documentContentHash", () => {
  it("is stable for the same content", () => {
    expect(documentContentHash("כותרת", "<p>גוף</p>")).toBe(
      documentContentHash("כותרת", "<p>גוף</p>")
    );
  });

  it("ignores surrounding whitespace", () => {
    expect(documentContentHash("  כותרת ", "<p>גוף</p>\n")).toBe(
      documentContentHash("כותרת", "<p>גוף</p>")
    );
  });

  it("changes when the title or the body changes", () => {
    const base = documentContentHash("כותרת", "<p>גוף</p>");
    expect(documentContentHash("כותרת אחרת", "<p>גוף</p>")).not.toBe(base);
    expect(documentContentHash("כותרת", "<p>גוף אחר</p>")).not.toBe(base);
  });
});

describe("chunkIndexHash", () => {
  it("differs from the plain content hash, so old chunks are rebuilt", () => {
    expect(chunkIndexHash("כותרת", "<p>גוף</p>")).not.toBe(
      documentContentHash("כותרת", "<p>גוף</p>")
    );
  });

  it("is stable for the same content and changes with it", () => {
    const base = chunkIndexHash("כותרת", "<p>גוף</p>");
    expect(chunkIndexHash("כותרת", "<p>גוף</p>")).toBe(base);
    expect(chunkIndexHash("כותרת", "<p>גוף אחר</p>")).not.toBe(base);
  });
});

describe("chunkDocument", () => {
  it("puts the page title in front of the first chunk only", () => {
    const text = [para("א", 900), para("ב", 900), para("ג", 900)].join("\n\n");
    const chunks = chunkDocument("  שיתוף הקלטה ", text);
    expect(chunks).toEqual(chunkPlainText(`שיתוף הקלטה\n\n${text}`));
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0]!.startsWith("שיתוף הקלטה\n\n")).toBe(true);
    expect(chunks[1]!.startsWith("שיתוף הקלטה")).toBe(false);
  });

  it("indexes a page with no text by its title, and an empty page not at all", () => {
    expect(chunkDocument("איפוס סיסמה", "")).toEqual(["איפוס סיסמה"]);
    expect(chunkDocument(" ", "")).toEqual([]);
    expect(chunkDocument("", "טקסט")).toEqual(["טקסט"]);
  });
});

describe("stripChunkTitle", () => {
  it("removes the title line only when the chunk starts with it", () => {
    expect(stripChunkTitle("כותרת\n\nגוף", "כותרת")).toBe("גוף");
    expect(stripChunkTitle("גוף בלי כותרת", "כותרת")).toBe("גוף בלי כותרת");
    expect(stripChunkTitle("כותרת\n\nגוף", "")).toBe("כותרת\n\nגוף");
  });
});

describe("htmlToPlainText with keepLinks", () => {
  const html =
    '<p>מחיקת קוקיז, <a href="https://computing.tau.ac.il/Cookies" target="_blank">מצורף קישור למדריך</a>.</p>';

  it("drops link addresses by default (search chunks)", () => {
    expect(htmlToPlainText(html)).toBe("מחיקת קוקיז, מצורף קישור למדריך.");
  });

  it("keeps the address after the link text when asked (model context)", () => {
    expect(htmlToPlainText(html, { keepLinks: true })).toBe(
      "מחיקת קוקיז, מצורף קישור למדריך (https://computing.tau.ac.il/Cookies)."
    );
  });

  it("does not repeat a URL that is already the link text", () => {
    expect(
      htmlToPlainText('<a href="https://a.example/x">https://a.example/x</a>', { keepLinks: true })
    ).toBe("https://a.example/x");
  });

  it("turns mailto links into the email address", () => {
    expect(
      htmlToPlainText('<a href="mailto:helpdesk@tau.ac.il?subject=x">כתבו לנו</a>', { keepLinks: true })
    ).toBe("כתבו לנו (helpdesk@tau.ac.il)");
    expect(
      htmlToPlainText('<a href="mailto:helpdesk@tau.ac.il">helpdesk@tau.ac.il</a>', { keepLinks: true })
    ).toBe("helpdesk@tau.ac.il");
  });

  it("keeps only the text for anchors, relative and javascript links", () => {
    expect(
      htmlToPlainText('<a href="#top">למעלה</a> <a href="javascript:alert(1)">x</a> <a href="/p">דף</a>', {
        keepLinks: true,
      })
    ).toBe("למעלה x דף");
  });

  it("decodes &amp; in the address and handles single quotes and formatting inside the link", () => {
    expect(
      htmlToPlainText("<a href='https://a.example/?a=1&amp;b=2'><b>לחצו</b> כאן</a>", { keepLinks: true })
    ).toBe("לחצו כאן (https://a.example/?a=1&b=2)");
  });
});
