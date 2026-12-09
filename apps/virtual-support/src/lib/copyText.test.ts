import { describe, expect, it } from "vitest";
import { answerCopyText } from "./copyText";

describe("answerCopyText", () => {
  it("removes citation markers and the space before punctuation", () => {
    expect(answerCopyText("שלב א [1]. שלב ב [1][2].")).toBe("שלב א. שלב ב.");
  });

  it("keeps a Markdown link's text and drops its URL", () => {
    expect(
      answerCopyText("מלאו את [הטופס](https://www.tau.ac.il/form) עד יום ה'.")
    ).toBe("מלאו את הטופס עד יום ה'.");
  });

  it("drops bare URLs and URL-only Markdown links", () => {
    expect(answerCopyText("ראו https://www.tau.ac.il/x לפרטים.")).toBe(
      "ראו לפרטים."
    );
    expect(
      answerCopyText("ראו [https://tau.ac.il](https://tau.ac.il) לפרטים [2].")
    ).toBe("ראו לפרטים.");
  });

  it("keeps line breaks and list layout", () => {
    expect(answerCopyText("שלבים:\n1. פתיחה [1]\n2. סגירה [2]\n")).toBe(
      "שלבים:\n1. פתיחה\n2. סגירה"
    );
  });
});
