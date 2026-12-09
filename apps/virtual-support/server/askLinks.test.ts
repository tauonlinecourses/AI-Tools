import { describe, expect, it } from "vitest";
import {
  collectLinkLabels,
  labelAnswerLinks,
  unlabelAnswerLinks,
} from "./askLinks";
import { processCitations } from "./askCitations";

const GUIDE = "https://example.ac.il/guide?a=1&b=2";
const ZOOM = "https://zoom.us/j/123";

describe("collectLinkLabels", () => {
  it("maps each address to its link text from the page HTML", () => {
    const labels = collectLinkLabels([
      `<p>ראו <a href="https://example.ac.il/guide?a=1&amp;b=2" target="_blank"><strong>מדריך התחברות</strong></a></p>`,
    ]);
    expect(labels.get(GUIDE)).toBe("מדריך התחברות");
  });

  it("keeps the first page's text when pages disagree", () => {
    const labels = collectLinkLabels([
      `<a href="${ZOOM}">כניסה לזום</a>`,
      `<a href="${ZOOM}">קישור</a>`,
    ]);
    expect(labels.get(ZOOM)).toBe("כניסה לזום");
  });

  it("skips links whose text is the URL, empty, a number or not http(s)", () => {
    const labels = collectLinkLabels([
      `<a href="${ZOOM}">${ZOOM}</a><a href="https://a.test/x"> </a>` +
        `<a href="https://b.test/y">3</a><a href="mailto:x@y.test">מייל</a>`,
    ]);
    expect(labels.size).toBe(0);
  });

  it("removes square brackets from labels", () => {
    const labels = collectLinkLabels([`<a href="${ZOOM}">[זום]</a>`]);
    expect(labels.get(ZOOM)).toBe("זום");
  });
});

describe("labelAnswerLinks", () => {
  const labels = new Map([
    [GUIDE, "מדריך התחברות"],
    [ZOOM, "כניסה לזום"],
  ]);

  it('turns the page\'s "text (url)" form into one link', () => {
    expect(labelAnswerLinks(`ראו מדריך התחברות (${GUIDE}) [1]`, labels)).toBe(
      `ראו [מדריך התחברות](${GUIDE}) [1]`
    );
  });

  it("labels a bare URL and keeps the sentence punctuation outside", () => {
    expect(labelAnswerLinks(`היכנסו כאן: ${ZOOM}. [2]`, labels)).toBe(
      `היכנסו כאן: [כניסה לזום](${ZOOM}). [2]`
    );
  });

  it("drops parentheses around a URL that follows other words", () => {
    expect(labelAnswerLinks(`היעזרו במדריך (${GUIDE}).`, labels)).toBe(
      `היעזרו במדריך [מדריך התחברות](${GUIDE}).`
    );
  });

  it("matches a decoded or slash-ended copy of the address", () => {
    const hebrew = "https://example.ac.il/%D7%93%D7%A3";
    const map = collectLinkLabels([`<a href="${hebrew}">דף</a>`]);
    expect(labelAnswerLinks("ראו https://example.ac.il/דף/", map)).toBe(
      "ראו [דף](https://example.ac.il/דף/)"
    );
  });

  it("leaves unknown URLs and existing Markdown links alone", () => {
    const text = `ראו https://other.test/x וגם [זום](${ZOOM})`;
    expect(labelAnswerLinks(text, labels)).toBe(text);
  });

  it("does not disturb citation markers", () => {
    const labeled = labelAnswerLinks(`שלב 1: ${ZOOM} [2][1]`, labels);
    const { text, order } = processCitations(labeled, 2);
    expect(text).toBe(`שלב 1: [כניסה לזום](${ZOOM}) [1][2]`);
    expect(order).toEqual([2, 1]);
  });
});

describe("unlabelAnswerLinks", () => {
  it('turns links back into the page\'s "text (url)" form', () => {
    expect(unlabelAnswerLinks(`ראו [מדריך התחברות](${GUIDE}) [1]`)).toBe(
      `ראו מדריך התחברות (${GUIDE}) [1]`
    );
  });
});
