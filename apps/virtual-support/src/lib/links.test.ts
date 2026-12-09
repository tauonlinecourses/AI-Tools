import { describe, expect, it } from "vitest";
import { displayUrl, hostLabel, splitLinks } from "./links";

describe("hostLabel", () => {
  it("shows the site name without www.", () => {
    expect(hostLabel("https://www.tau.ac.il/students/guide?x=1")).toBe("tau.ac.il");
    expect(hostLabel("https://zoom.us/j/123")).toBe("zoom.us");
  });

  it("falls back to the address when it does not parse", () => {
    expect(hostLabel("https://")).toBe("https://");
  });
});

describe("splitLinks", () => {
  it("returns plain text unchanged when there is no link", () => {
    expect(splitLinks("אין קישור כאן.")).toEqual([{ type: "text", text: "אין קישור כאן." }]);
  });

  it("finds a URL inside Hebrew text", () => {
    expect(splitLinks("למדריך: https://computing.tau.ac.il/Cookies והלאה")).toEqual([
      { type: "text", text: "למדריך: " },
      { type: "link", url: "https://computing.tau.ac.il/Cookies" },
      { type: "text", text: " והלאה" },
    ]);
  });

  it("leaves sentence punctuation and an unmatched ')' outside the link", () => {
    expect(splitLinks("מדריך (https://a.example/x).")).toEqual([
      { type: "text", text: "מדריך (" },
      { type: "link", url: "https://a.example/x" },
      { type: "text", text: ")." },
    ]);
  });

  it("keeps a ')' that is part of the URL", () => {
    expect(splitLinks("https://en.wikipedia.org/wiki/A_(b) סוף")[0]).toEqual({
      type: "link",
      url: "https://en.wikipedia.org/wiki/A_(b)",
    });
  });

  it("stops before a citation marker", () => {
    expect(splitLinks("https://a.example/x[1]")).toEqual([
      { type: "link", url: "https://a.example/x" },
      { type: "text", text: "[1]" },
    ]);
  });

  it("ignores a bare scheme and non-web schemes", () => {
    expect(splitLinks("https:// ו-javascript:alert(1)")).toEqual([
      { type: "text", text: "https:// ו-javascript:alert(1)" },
    ]);
  });
});

describe("displayUrl", () => {
  it("decodes percent-encoded Hebrew for display", () => {
    expect(displayUrl("https://a.example/panopto#%D7%A4%D7%A8%D7%A1%D7%95%D7%9D")).toBe(
      "https://a.example/panopto#פרסום"
    );
  });

  it("returns the raw URL when it cannot be decoded", () => {
    expect(displayUrl("https://a.example/%E0%A4%A")).toBe("https://a.example/%E0%A4%A");
  });
});

describe("splitLinks with Markdown links", () => {
  it("turns [url](url) into a single link, without brackets", () => {
    expect(
      splitLinks("גש לקישור: [https://computing.tau.ac.il/Cookies](https://computing.tau.ac.il/Cookies) [1]")
    ).toEqual([
      { type: "text", text: "גש לקישור: " },
      { type: "link", url: "https://computing.tau.ac.il/Cookies" },
      { type: "text", text: " [1]" },
    ]);
  });

  it("keeps the text of [text](url) as the link label", () => {
    expect(splitLinks("ראו [המדריך](https://a.example/guide).")).toEqual([
      { type: "text", text: "ראו " },
      { type: "link", url: "https://a.example/guide", label: "המדריך" },
      { type: "text", text: "." },
    ]);
  });

  it("handles parentheses inside the Markdown URL", () => {
    expect(splitLinks("[ויקי](https://en.wikipedia.org/wiki/A_(b))")).toEqual([
      { type: "link", url: "https://en.wikipedia.org/wiki/A_(b)", label: "ויקי" },
    ]);
  });

  it("leaves citation markers and non-link brackets alone", () => {
    expect(splitLinks("לחצו על [שמירה] [1]")).toEqual([{ type: "text", text: "לחצו על [שמירה] [1]" }]);
  });
});
