import { describe, expect, it, vi } from "vitest";
import { AIRequestError } from "@workspace/ai-client/server";
import { QaInputError, readTitle, runQaAction } from "./handler";
import { BlockedUrlError, assertPublicHost, isPrivateAddress, safeFetch } from "./safeFetch";

const okHost = async () => undefined;

function htmlResponse(body: string, status = 200, headers: Record<string, string> = {}) {
  return new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8", ...headers } });
}

describe("isPrivateAddress", () => {
  it("blocks private, loopback and link-local addresses", () => {
    for (const ip of ["10.0.0.1", "127.0.0.1", "169.254.169.254", "172.16.5.4", "192.168.1.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
  });
  it("allows public addresses", () => {
    for (const ip of ["132.66.0.1", "8.8.8.8", "2606:4700::1111"]) {
      expect(isPrivateAddress(ip), ip).toBe(false);
    }
  });
  it("refuses localhost and private IP literals without DNS", async () => {
    await expect(assertPublicHost("localhost")).rejects.toBeInstanceOf(BlockedUrlError);
    await expect(assertPublicHost("127.0.0.1")).rejects.toBeInstanceOf(BlockedUrlError);
  });
});

describe("safeFetch", () => {
  it("follows redirects manually and checks every hop", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 301, headers: { location: "/new" } }))
      .mockResolvedValueOnce(htmlResponse("<title>new</title>"));
    const hostCheck = vi.fn(okHost);
    const res = await safeFetch("https://example.org/old", { fetchImpl, hostCheck });
    expect(res.finalUrl).toBe("https://example.org/new");
    expect(res.redirects).toBe(1);
    expect(res.body).toContain("new");
    expect(hostCheck).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[0][1].redirect).toBe("manual");
  });

  it("refuses a redirect to a blocked host", async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "http://10.0.0.5/" } }));
    await expect(safeFetch("https://example.org/", { fetchImpl })).rejects.toBeInstanceOf(BlockedUrlError);
  });

  it("caps the body size", async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(htmlResponse("x".repeat(5000)));
    const res = await safeFetch("https://example.org/", { fetchImpl, hostCheck: okHost, maxBytes: 100 });
    expect(res.body.length).toBe(100);
    expect(res.truncated).toBe(true);
  });
});

describe("fetch-page", () => {
  it("only fetches the Innovative Learning site", async () => {
    const fetchImpl = vi.fn();
    await expect(runQaAction({ action: "fetch-page", url: "https://example.com/" }, { fetchImpl })).rejects.toBeInstanceOf(QaInputError);
    await expect(
      runQaAction({ action: "fetch-page", url: "https://innovative-learning.tau.ac.il.evil.com/" }, { fetchImpl }),
    ).rejects.toBeInstanceOf(QaInputError);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses a redirect off the site", async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "https://example.com/" } }));
    await expect(
      runQaAction({ action: "fetch-page", url: "https://innovative-learning.tau.ac.il/x" }, { fetchImpl, hostCheck: okHost }),
    ).rejects.toMatchObject({ status: 422 });
  });

  it("returns the page html", async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(htmlResponse("<html><title>עמוד</title></html>"));
    const res = (await runQaAction(
      { action: "fetch-page", url: "http://innovative-learning.tau.ac.il/Peer_Viewing" },
      { fetchImpl, hostCheck: okHost },
    )) as { html: string; finalUrl: string };
    expect(res.html).toContain("עמוד");
    expect(res.finalUrl).toBe("https://innovative-learning.tau.ac.il/Peer_Viewing");
  });
});

describe("check-links", () => {
  it("reports status, redirects and target titles", async () => {
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith("/about-us")) return htmlResponse("<title>אודות | מרכז</title><h1 class='x'>אודות</h1>");
      if (url.endsWith("/gone")) return htmlResponse("<title>הדף לא נמצא</title>", 404);
      if (url.startsWith("https://ext.example")) {
        return init.method === "HEAD" ? new Response(null, { status: 405 }) : htmlResponse("<title>ext</title>");
      }
      return new Response(null, { status: 500 });
    });
    const res = (await runQaAction(
      {
        action: "check-links",
        links: [
          "https://innovative-learning.tau.ac.il/about-us",
          "https://innovative-learning.tau.ac.il/gone",
          "https://ext.example/page",
          "ftp://x/",
        ],
      },
      { fetchImpl: fetchImpl as unknown as typeof fetch, hostCheck: okHost },
    )) as { results: { status: number; targetH1: string; error: string }[] };
    expect(res.results[0]).toMatchObject({ status: 200, targetH1: "אודות", targetTitle: "אודות | מרכז" });
    expect(res.results[1]).toMatchObject({ status: 404 });
    expect(res.results[2]).toMatchObject({ status: 200, targetTitle: "ext" });
    expect(res.results[3]).toMatchObject({ error: "blocked" });
  });

  it("limits links per call", async () => {
    await expect(
      runQaAction({ action: "check-links", links: Array.from({ length: 41 }, (_, i) => `https://a.example/${i}`) }),
    ).rejects.toMatchObject({ status: 413 });
  });

  it("reads titles and spots the not-found page", () => {
    expect(readTitle("<title>הדף לא נמצא | אתר</title>").notFound).toBe(true);
    expect(readTitle("<title>דף לא נמצא | אוניברסיטת ת\"א</title>").notFound).toBe(true);
    expect(readTitle("<title>סדנאות</title><h1>סדנאות &amp; קורסים</h1>")).toEqual({ title: "סדנאות", h1: "סדנאות & קורסים", notFound: false });
  });
});

describe("AI actions", () => {
  it("runs proofreading as drupal-tool with the proofread task", async () => {
    const chat = vi.fn().mockResolvedValue({
      content: JSON.stringify({ issues: [{ blockId: "b1", quote: "שלומ", suggestion: "שלום", kind: "spelling", confidence: "high", explanation: "" }] }),
      usage: null,
      task: "drupal-tool.proofread",
      model: "gpt-6-luna",
    });
    const res = (await runQaAction({ action: "proofread", blocks: [{ id: "b1", text: "שלומ עולם" }] }, { chat })) as { issues: unknown[] };
    expect(res.issues).toHaveLength(1);
    expect(chat.mock.calls[0][0].task).toBe("drupal-tool.proofread");
    expect(chat.mock.calls[0][1]).toEqual({ toolId: "drupal-tool" });
  });

  it("rejects too much text", async () => {
    const chat = vi.fn();
    await expect(
      runQaAction({ action: "proofread", blocks: [{ id: "b1", text: "א".repeat(7000) }, { id: "b2", text: "א".repeat(7000) }] }, { chat }),
    ).rejects.toMatchObject({ status: 413 });
    expect(chat).not.toHaveBeenCalled();
  });

  it("says clearly when the OpenAI key is missing", async () => {
    const chat = vi.fn().mockRejectedValue(new AIRequestError("AI request failed (500): Missing OPENAI_API_KEY on server.", 500));
    await expect(
      runQaAction({ action: "link-match", pairs: [{ id: "l1", linkText: "א", context: "", targetTitle: "ב", targetH1: "" }] }, { chat }),
    ).rejects.toMatchObject({ status: 503, message: expect.stringContaining("OPENAI_API_KEY") });
  });

  it("rejects unknown actions", async () => {
    await expect(runQaAction({ action: "nope" })).rejects.toBeInstanceOf(QaInputError);
  });
});
