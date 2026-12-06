import { describe, expect, it } from "vitest";
import peerViewing from "./__fixtures__/peer-viewing.html?raw";
import { contrastRatio, colorFindings, inlineStyleFindings, parseColor, toHex } from "./colors";
import { extractPage, structureFindings } from "./extract";
import { linksToCheck, networkLinkFindings, offlineLinkFindings, linkVerdictFindings, linkMatchCandidates } from "./links";
import { parseHtml, sanitizeHtml } from "./sanitize";
import { batchBlocks, offlineTextFindings, proofreadFindings } from "./text";
import { parsePageUrl } from "./url";
import type { PageLink, TextBlock } from "./types";

const PAGE_URL = "https://innovative-learning.tau.ac.il/Peer_Viewing";

function link(href: string, extra: Partial<PageLink> = {}): PageLink {
  let absolute = "";
  try {
    absolute = /^(mailto|tel|javascript):/i.test(href) ? href : new URL(href, PAGE_URL).toString();
  } catch {
    absolute = "";
  }
  return { id: "l1", href, absolute, text: "קישור", target: "", context: "", selector: "a", ...extra };
}

function block(text: string, id = "b1"): TextBlock {
  return { id, tag: "p", text, selector: "p" };
}

describe("parsePageUrl", () => {
  it("accepts full addresses, bare hosts and paths", () => {
    expect(parsePageUrl(PAGE_URL)).toEqual({ ok: true, url: PAGE_URL });
    expect(parsePageUrl("innovative-learning.tau.ac.il/Peer_Viewing")).toEqual({ ok: true, url: PAGE_URL });
    expect(parsePageUrl("/Peer_Viewing")).toEqual({ ok: true, url: PAGE_URL });
    expect(parsePageUrl("http://www.innovative-learning.tau.ac.il/Peer_Viewing#x")).toEqual({ ok: true, url: PAGE_URL });
  });

  it("rejects other sites and empty input", () => {
    expect(parsePageUrl("https://example.com/").ok).toBe(false);
    expect(parsePageUrl("https://innovative-learning.tau.ac.il.evil.com/").ok).toBe(false);
    expect(parsePageUrl("ftp://innovative-learning.tau.ac.il/").ok).toBe(false);
    expect(parsePageUrl("  ").ok).toBe(false);
  });
});

describe("colours", () => {
  it("parses and compares colours", () => {
    expect(toHex(parseColor("rgb(0, 0, 0)")!)).toBe("#000000");
    expect(toHex(parseColor("#FFF")!)).toBe("#ffffff");
    expect(parseColor("rgba(0,0,0,0)")!.a).toBe(0);
    expect(contrastRatio(parseColor("#000")!, parseColor("#fff")!)).toBeCloseTo(21, 0);
  });

  it("flags broken inline colour values", () => {
    const f = inlineStyleFindings([
      { selector: "p", style: "color:#; background-color:#" },
      { selector: "span", style: "color:#000000; font-size:16px" },
      { selector: "i", style: "color: #12345" },
    ]);
    expect(f.map((x) => x.selector)).toEqual(["p", "p", "i"]);
    expect(f.every((x) => x.ruleId === "colors.inline-broken")).toBe(true);
  });

  it("groups disallowed body colours and reports low contrast", () => {
    const white = parseColor("#fff")!;
    const grey = parseColor("#999999")!;
    const f = colorFindings([
      { role: "body", color: grey, background: white, selector: "p:nth-of-type(1)", text: "א" },
      { role: "body", color: grey, background: white, selector: "p:nth-of-type(2)", text: "ב" },
      { role: "body", color: parseColor("#000")!, background: white, selector: "p:nth-of-type(3)", text: "ג" },
    ]);
    const body = f.filter((x) => x.ruleId === "colors.body");
    expect(body).toHaveLength(1);
    expect(body[0].title).toContain("#999999");
    expect(f.some((x) => x.ruleId === "colors.contrast")).toBe(true);
  });
});

describe("offline link rules", () => {
  it("finds malformed and risky links", () => {
    const f = offlineLinkFindings([
      link("http://mailto:innovtl@tauex.tau.ac.il"),
      link("#"),
      link("mailto:not-an-email"),
      link("http://example.com/page"),
      link("/node/12/edit"),
      link("/files/Fink, 2003.pdf"),
      link("https://innovative-learning.tau.ac.il/about-us"),
    ]);
    const rules = f.map((x) => x.ruleId);
    expect(rules.filter((r) => r === "links.malformed")).toHaveLength(3);
    expect(rules).toContain("links.https");
    expect(rules).toContain("links.admin");
    expect(rules).toContain("links.encoding");
    expect(rules).toContain("links.file-new-tab");
  });

  it("checks only unique web links over the network", () => {
    const list = linksToCheck([
      link("/a"),
      link("/a#top"),
      link("mailto:x@y.com"),
      link("http://mailto:x@y.com"),
      link("https://www.youtube.com/user/TAUVOD"),
    ]);
    expect(list.map((l) => l.absolute)).toEqual([
      "https://innovative-learning.tau.ac.il/a",
      "https://www.youtube.com/user/TAUVOD",
    ]);
  });

  it("turns network results into findings", () => {
    const links = [link("/gone"), link("/moved"), link("/fine"), link("https://x.com/blocked")];
    const results = [
      { href: links[0].absolute, status: 404, finalUrl: links[0].absolute, redirects: 0, contentType: "text/html", targetTitle: "", targetH1: "", notFoundPage: false, error: "" },
      { href: links[1].absolute, status: 200, finalUrl: "https://innovative-learning.tau.ac.il/new", redirects: 1, contentType: "text/html", targetTitle: "חדש", targetH1: "", notFoundPage: false, error: "" },
      { href: links[2].absolute, status: 200, finalUrl: links[2].absolute, redirects: 0, contentType: "text/html", targetTitle: "t", targetH1: "h", notFoundPage: false, error: "" },
      { href: links[3].absolute, status: 403, finalUrl: links[3].absolute, redirects: 0, contentType: "", targetTitle: "", targetH1: "", notFoundPage: false, error: "" },
    ];
    const f = networkLinkFindings(links, results);
    expect(f.map((x) => [x.ruleId, x.severity])).toEqual([
      ["links.broken", "error"],
      ["links.redirect", "info"],
      ["links.broken", "warning"],
    ]);
    const cands = linkMatchCandidates(links, results);
    expect(cands.map((c) => c.link.href)).toEqual(["/moved", "/fine"]);
    const v = linkVerdictFindings(cands, [
      { id: "l1", verdict: "mismatch", reason: "לא תואם" },
    ]);
    expect(v).toHaveLength(1);
  });
});

describe("offline text rules", () => {
  it("finds spacing, repeats, brackets and mixed script", () => {
    const f = offlineTextFindings([
      block("שלום  עולם"),
      block("זה משפט ."),
      block("של של הסדנה"),
      block("הסבר (ללא סגירה"),
      block("שלוםt לכולם"),
      block("לורם איפסום"),
      block("אוניברסיטת ת\"א"),
    ]);
    const rules = f.map((x) => x.ruleId);
    expect(rules.filter((r) => r === "text.spaces")).toHaveLength(2);
    expect(rules).toContain("text.repeated-word");
    expect(rules).toContain("text.brackets");
    expect(rules).toContain("text.mixed-script");
    expect(rules).toContain("text.banned");
    expect(rules).toContain("text.preferred-spelling");
  });

  it("does not flag clean Hebrew text or acronyms", () => {
    const f = offlineTextFindings([block('ד"ר כהן מלמד בסדנה, ומשתתפים בה 20 מרצים.')]);
    expect(f).toEqual([]);
  });

  it("drops AI quotes that are not in the block", () => {
    const blocks = [block("המרצה הסבירה את הנושא בצורה ברורה")];
    const f = proofreadFindings(blocks, [
      { blockId: "b1", quote: "הסבירה", suggestion: "הסבירה", kind: "spelling", confidence: "high", explanation: "" },
      { blockId: "b1", quote: "לא קיים", suggestion: "x", kind: "spelling", confidence: "high", explanation: "" },
      { blockId: "b1", quote: "בצורה  ברורה", suggestion: "באופן ברור", kind: "wording", confidence: "medium", explanation: "" },
    ]);
    expect(f).toHaveLength(1);
    expect(f[0].severity).toBe("info");
  });

  it("batches blocks under a character budget", () => {
    const blocks = Array.from({ length: 5 }, (_, i) => block("א".repeat(400), `b${i}`));
    expect(batchBlocks(blocks, 1000).map((b) => b.length)).toEqual([2, 2, 1]);
  });
});

describe("Peer_Viewing fixture", () => {
  const doc = parseHtml(sanitizeHtml(peerViewing, PAGE_URL));
  const page = extractPage(doc, PAGE_URL);

  it("reads the main content only", () => {
    expect(page.rootSelector).toBe("#block-system-main");
    expect(page.blocks.length).toBeGreaterThan(5);
    expect(page.links.length).toBeGreaterThan(3);
    expect(page.blocks.every((b) => b.text.trim().length > 0)).toBe(true);
  });

  it("finds the known problems in the content", () => {
    const linkRules = offlineLinkFindings(page.links);
    expect(linkRules.some((f) => f.ruleId === "links.malformed" && f.evidence === "http://mailto:innovtl@tauex.tau.ac.il")).toBe(true);
    expect(linkRules.some((f) => f.ruleId === "links.file-new-tab" && f.evidence?.includes("DOCX"))).toBe(true);
    // "Fink, 2003.pdf" sits in the side menu, outside the content root.
    expect(page.links.some((l) => l.href.includes("Fink"))).toBe(false);
    const styles = inlineStyleFindings(page.styles);
    expect(styles.some((f) => f.evidence?.includes("color:#;"))).toBe(true);
  });

  it("strips scripts and makes addresses absolute", () => {
    const html = sanitizeHtml(peerViewing, PAGE_URL);
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/\son[a-z]+=/i);
    expect(html).toContain('href="https://innovative-learning.tau.ac.il/sites/default/files/advagg_css/');
  });

  it("runs structure checks without errors", () => {
    expect(() => structureFindings(doc, page, true)).not.toThrow();
  });
});
