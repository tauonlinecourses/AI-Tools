import { describe, expect, it } from "vitest";
import {
  decideAnswer,
  normalizeMarkdownLinks,
  isRefusal,
  normalizeCitations,
  processCitations,
  REFUSAL_SENTENCE,
  stripCitationMarkers,
} from "./askCitations";

describe("normalizeCitations", () => {
  it("expands lists and Hebrew document labels", () => {
    expect(normalizeCitations("שלב א [1, 2]. שלב ב [מסמך 3].")).toBe(
      "שלב א [1][2]. שלב ב [3]."
    );
  });

  it("collapses the context header format", () => {
    expect(normalizeCitations("ראו [מסמך 2: איחוד אתרים (Moodle)].")).toBe(
      "ראו [2]."
    );
  });

  it("leaves non-citation brackets alone", () => {
    expect(normalizeCitations("לחצו על [שמירה] ואז [OK]")).toBe(
      "לחצו על [שמירה] ואז [OK]"
    );
  });
});

describe("processCitations", () => {
  it("renumbers pages by first appearance", () => {
    const r = processCitations("א [3]. ב [1]. ג [3][1].", 3);
    expect(r.text).toBe("א [1]. ב [2]. ג [1][2].");
    expect(r.order).toEqual([3, 1]);
  });

  it("drops markers for pages that were not sent", () => {
    const r = processCitations("א [1]. ב [7]. ג [0].", 2);
    expect(r.text).toBe("א [1]. ב. ג.");
    expect(r.order).toEqual([1]);
  });

  it("dedupes repeated markers", () => {
    expect(processCitations("א [2][2] [2].", 2).text).toBe("א [1].");
  });

  it("returns an empty order when nothing is cited", () => {
    const r = processCitations("תשובה בלי ציטוטים.", 3);
    expect(r.order).toEqual([]);
    expect(r.text).toBe("תשובה בלי ציטוטים.");
  });

  it("accepts spaces inside the brackets", () => {
    const r = processCitations("א [ 2 ].", 2);
    expect(r.text).toBe("א [1].");
    expect(r.order).toEqual([2]);
  });

  it("treats every marker as invalid when no pages were sent", () => {
    const r = processCitations("א [1].", 0);
    expect(r.order).toEqual([]);
    expect(r.text).toBe("א.");
  });

  it("keeps step lists and line breaks intact", () => {
    const r = processCitations("1. היכנסו [2]\n2. לחצו שמירה [2]", 2);
    expect(r.text).toBe("1. היכנסו [1]\n2. לחצו שמירה [1]");
  });
});

describe("refusal and history helpers", () => {
  it("detects the refusal sentence even with stray markers", () => {
    expect(isRefusal(REFUSAL_SENTENCE)).toBe(true);
    expect(isRefusal(`${REFUSAL_SENTENCE} [1]`)).toBe(true);
    expect(isRefusal("יש לבצע את השלבים [1].")).toBe(false);
  });

  it("does not treat a partial answer that mentions missing info as a refusal", () => {
    expect(
      isRefusal(
        `1. היכנסו לאתר הקורס [1].\n2. העתיקו את הקישור [1].\n${REFUSAL_SENTENCE}`
      )
    ).toBe(false);
  });

  it("detects the refusal with quotes, no final period, or a short lead-in", () => {
    expect(isRefusal(`"${REFUSAL_SENTENCE}"`)).toBe(true);
    expect(isRefusal(REFUSAL_SENTENCE.replace(/\.$/, ""))).toBe(true);
    expect(isRefusal(`מצטער, ${REFUSAL_SENTENCE}`)).toBe(true);
  });

  it("does not treat an empty answer as a refusal", () => {
    expect(isRefusal("")).toBe(false);
  });

  it("strips markers from history text", () => {
    expect(stripCitationMarkers("א [1]. ב [1, 2].")).toBe("א. ב.");
  });
});

describe("decideAnswer", () => {
  const sent = ["page-1", "page-2", "page-3"];

  it("shows only the cited pages, renumbered in citation order", () => {
    const d = decideAnswer("א [3]. ב [1]. ג [3].", sent);
    expect(d).toEqual({
      outcome: "answered",
      answer: "א [1]. ב [2]. ג [1].",
      sources: ["page-3", "page-1"],
      cited: true,
    });
  });

  it("never lists a page that was sent but not cited", () => {
    expect(decideAnswer("א [2].", sent).sources).toEqual(["page-2"]);
  });

  it("replaces an answer with no citations by the not-covered sentence, with no sources", () => {
    const d = decideAnswer("1. פתחו את הדפדפן.\n2. מחקו קוקיז.", sent);
    expect(d.outcome).toBe("uncited");
    expect(d.answer).toBe(REFUSAL_SENTENCE);
    expect(d.sources).toEqual([]);
    expect(d.cited).toBe(false);
    expect(d.modelAnswer).toBe("1. פתחו את הדפדפן.\n2. מחקו קוקיז.");
  });

  it("treats citations only to pages that were not sent as uncited", () => {
    const d = decideAnswer("א [7].", sent);
    expect(d.outcome).toBe("uncited");
    expect(d.sources).toEqual([]);
  });

  it("returns a refusal with no sources", () => {
    const d = decideAnswer(`${REFUSAL_SENTENCE} [1]`, sent);
    expect(d).toEqual({ outcome: "refused", answer: REFUSAL_SENTENCE, sources: [], cited: false });
  });
});

describe("normalizeMarkdownLinks", () => {
  it("turns [url](url) into the bare URL and keeps the citation", () => {
    expect(
      normalizeMarkdownLinks(
        "גש לקישור: [https://computing.tau.ac.il/Cookies](https://computing.tau.ac.il/Cookies) [1][2]"
      )
    ).toBe("גש לקישור: https://computing.tau.ac.il/Cookies [1][2]");
  });

  it("turns [text](url) into 'text (url)'", () => {
    expect(normalizeMarkdownLinks("ראו [המדריך](https://a.example/guide) [1].")).toBe(
      "ראו המדריך (https://a.example/guide) [1]."
    );
  });

  it("leaves citations and other brackets alone", () => {
    expect(normalizeMarkdownLinks("לחצו על [שמירה] [1] (ואז OK).")).toBe("לחצו על [שמירה] [1] (ואז OK).");
  });

  it("is applied before citations are processed", () => {
    const d = decideAnswer("המדריך: [https://a.example/x](https://a.example/x) [1]", ["page-1"]);
    expect(d.answer).toBe("המדריך: https://a.example/x [1]");
    expect(d.sources).toEqual(["page-1"]);
  });
});
