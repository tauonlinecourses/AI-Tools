/// <reference types="node" />
/**
 * Drupal Helper Page QA server actions. Auth (Platform login + `drupal-tool`
 * access) runs in `api/drupal-qa.ts` before this.
 *
 * Actions:
 *   fetch-page   { url }                 → page HTML (site host only)
 *   check-links  { links: string[] }     → status, redirects, target title per link
 *   proofread    { blocks, spellings? }  → AI proofreading issues
 *   link-match   { pairs }               → AI "does the link go to the right page"
 *   spec-compare { spec, page }          → AI check of plain-language requirements
 */
import { runChat, AIRequestError } from "@workspace/ai-client/server";
import { BlockedUrlError, mapLimit, safeFetch, type HostCheck } from "./safeFetch";

export const SITE_HOST = "innovative-learning.tau.ac.il";
const TOOL_ID = "drupal-tool";

const MAX_LINKS_PER_CALL = 40;
const MAX_URL_LENGTH = 2048;
const MAX_BLOCKS = 80;
const MAX_PROOFREAD_CHARS = 12_000;
const MAX_PAIRS = 30;
const MAX_SPEC_CHARS = 14_000;

export class QaInputError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "QaInputError";
    this.status = status;
  }
}

export type QaDeps = {
  fetchImpl?: typeof fetch;
  hostCheck?: HostCheck;
  chat?: typeof runChat;
};

function siteOnly(url: URL): void {
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host !== SITE_HOST) throw new BlockedUrlError("outside site");
}

function str(v: unknown, max: number): string {
  return typeof v === "string" ? v.slice(0, max) : "";
}

// ---------------------------------------------------------------- fetch-page

export async function fetchPage(body: Record<string, unknown>, deps: QaDeps = {}) {
  const raw = str(body.url, MAX_URL_LENGTH);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new QaInputError("כתובת לא תקינה.");
  }
  url.protocol = "https:";
  try {
    siteOnly(url);
  } catch {
    throw new QaInputError(`אפשר לבדוק רק עמודים באתר ${SITE_HOST}.`);
  }
  url.hash = "";

  try {
    const res = await safeFetch(url.toString(), {
      timeoutMs: 15_000,
      maxBytes: 3 * 1024 * 1024,
      allowUrl: siteOnly,
      fetchImpl: deps.fetchImpl,
      hostCheck: deps.hostCheck,
    });
    if (!/html/i.test(res.contentType)) {
      throw new QaInputError("הכתובת לא מחזירה עמוד אינטרנט.", 422);
    }
    return {
      finalUrl: res.finalUrl,
      status: res.status,
      html: res.body,
      truncated: res.truncated,
      fetchedAt: new Date().toISOString(),
    };
  } catch (err) {
    if (err instanceof QaInputError) throw err;
    if (err instanceof BlockedUrlError) throw new QaInputError("העמוד מפנה לכתובת מחוץ לאתר.", 422);
    const aborted = err instanceof Error && err.name === "AbortError";
    throw new QaInputError(aborted ? "האתר לא ענה בזמן. נסו שוב." : "לא הצלחנו לטעון את העמוד.", 502);
  }
}

// --------------------------------------------------------------- check-links

/** The site's own 404 title is "דף לא נמצא | אוניברסיטת ת"א". */
const NOT_FOUND_RE = /(page not found|(?:ה)?(?:דף|עמוד)(?: המבוקש)? לא נמצא|\b404\b)/i;

export function readTitle(html: string): { title: string; h1: string; notFound: boolean } {
  const clean = (s: string) =>
    s
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/&#0?39;/g, "'")
      .replace(/\s+/g, " ")
      .trim();
  const title = clean(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "");
  const h1 = clean(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? "");
  const bodyClass = /<body[^>]*class="([^"]*)"/i.exec(html)?.[1] ?? "";
  const notFound = NOT_FOUND_RE.test(title) || NOT_FOUND_RE.test(h1) || /page-404|not-found/i.test(bodyClass);
  return { title: title.slice(0, 200), h1: h1.slice(0, 200), notFound };
}

type LinkResult = {
  href: string;
  status: number;
  finalUrl: string;
  redirects: number;
  contentType: string;
  targetTitle: string;
  targetH1: string;
  notFoundPage: boolean;
  error: string;
};

async function checkOne(href: string, deps: QaDeps): Promise<LinkResult> {
  const base: LinkResult = {
    href,
    status: 0,
    finalUrl: "",
    redirects: 0,
    contentType: "",
    targetTitle: "",
    targetH1: "",
    notFoundPage: false,
    error: "",
  };
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return { ...base, error: "כתובת לא תקינה" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { ...base, error: "blocked" };

  const internal = url.hostname.toLowerCase().replace(/^www\./, "") === SITE_HOST;
  const opts = { fetchImpl: deps.fetchImpl, hostCheck: deps.hostCheck };
  try {
    // Internal pages: GET, to read the title and h1. External: HEAD first.
    let res = internal
      ? await safeFetch(href, { ...opts, method: "GET", maxBytes: 200 * 1024 })
      : await safeFetch(href, { ...opts, method: "HEAD" });
    if (!internal && (res.status === 405 || res.status === 403 || res.status === 501 || res.status === 400 || res.status === 404)) {
      res = await safeFetch(href, { ...opts, method: "GET", maxBytes: 64 * 1024 });
    }
    const info = res.body ? readTitle(res.body) : { title: "", h1: "", notFound: false };
    return {
      ...base,
      status: res.status,
      finalUrl: res.finalUrl,
      redirects: res.redirects,
      contentType: res.contentType,
      targetTitle: info.title,
      targetH1: info.h1,
      notFoundPage: res.status < 400 && internal && info.notFound,
    };
  } catch (err) {
    if (err instanceof BlockedUrlError) return { ...base, error: "blocked" };
    const name = err instanceof Error ? err.name : "";
    const msg = err instanceof Error ? err.message : String(err);
    if (name === "AbortError") return { ...base, error: "timeout" };
    if (/ENOTFOUND|EAI_AGAIN/.test(msg + String((err as { cause?: { code?: string } })?.cause?.code ?? ""))) {
      return { ...base, error: "השרת לא קיים (DNS)" };
    }
    return { ...base, error: msg.slice(0, 120) || "שגיאת רשת" };
  }
}

export async function checkLinks(body: Record<string, unknown>, deps: QaDeps = {}) {
  const links = Array.isArray(body.links) ? body.links : [];
  if (links.length === 0) return { results: [] };
  if (links.length > MAX_LINKS_PER_CALL) throw new QaInputError(`עד ${MAX_LINKS_PER_CALL} קישורים בכל בקשה.`, 413);
  const hrefs = links.map((l) => str(l, MAX_URL_LENGTH)).filter(Boolean);
  const results = await mapLimit(hrefs, 6, (h) => checkOne(h, deps));
  return { results };
}

// -------------------------------------------------------------------- AI

function parseJson<T>(content: string): T {
  try {
    return JSON.parse(content) as T;
  } catch {
    throw new QaInputError("תשובת ה-AI לא הייתה תקינה. נסו שוב.", 502);
  }
}

const PROOFREAD_PROMPT = `You proofread pages of the Tel Aviv University "Innovative Learning" website. Text is mostly Hebrew, sometimes English.

You get JSON: {"blocks":[{"id","text"}], "preferredSpellings":[...]}. Return every definite mistake:
- spelling mistakes and typos (missing, extra or swapped letters; wrong final letters like מ/ם)
- grammar mistakes (gender or number agreement, wrong preposition)
- punctuation mistakes (missing or doubled punctuation, wrong quote marks inside Hebrew acronyms)

Rules:
- Do NOT report style preferences, rephrasing ideas, missing niqqud, or legitimate alternative spellings (כתיב מלא and כתיב חסר are both fine unless inconsistent in the same block).
- Do NOT report names of people, courses, units, tools, English product names, acronyms or URLs.
- "quote" must be copied character-for-character from the block text: the shortest substring that contains the mistake (usually 1 to 4 words).
- "suggestion" is the corrected replacement for exactly that quote.
- "kind" is one of: spelling, grammar, punctuation, wording.
- "confidence" is one of: high, medium, low. Use high only when you are sure.
- "explanation" is a short Hebrew sentence.
- If a block has no mistakes, return nothing for it. If nothing is wrong, return {"issues": []}.`;

export async function proofread(body: Record<string, unknown>, deps: QaDeps = {}) {
  const blocks = (Array.isArray(body.blocks) ? body.blocks : [])
    .slice(0, MAX_BLOCKS)
    .map((b) => ({ id: str((b as { id?: unknown })?.id, 20), text: str((b as { text?: unknown })?.text, MAX_PROOFREAD_CHARS) }))
    .filter((b) => b.id && b.text.trim());
  if (blocks.length === 0) return { issues: [] };
  const total = blocks.reduce((n, b) => n + b.text.length, 0);
  if (total > MAX_PROOFREAD_CHARS) throw new QaInputError("יותר מדי טקסט בבקשה אחת.", 413);
  const spellings = (Array.isArray(body.spellings) ? body.spellings : []).slice(0, 50);

  const chat = deps.chat ?? runChat;
  const result = await chat(
    {
      task: "drupal-tool.proofread",
      systemPrompt: PROOFREAD_PROMPT,
      messages: [{ role: "user", content: JSON.stringify({ blocks, preferredSpellings: spellings }) }],
    },
    { toolId: TOOL_ID },
  );
  const parsed = parseJson<{ issues?: unknown[] }>(result.content);
  const issues = (Array.isArray(parsed.issues) ? parsed.issues : []).filter(
    (i): i is Record<string, string> => !!i && typeof i === "object",
  );
  return { issues, usage: result.usage };
}

const LINK_MATCH_PROMPT = `You check links on a Tel Aviv University website page. For each link you get its visible text, the sentence around it, and the title and main heading of the page it opens.

Decide if the link goes to the page its text and context promise:
- "match": the target is plausibly what the text describes (also when the wording differs, or the target is a broader page that contains it, or a registration form for the described event).
- "mismatch": the target is clearly about a different subject (e.g. text says "observation guide", target is the contact page).
- "unclear": not enough information.

Generic link texts ("לחצו כאן", "כאן", "לפרטים", "read more") are judged by the sentence around them.
"reason" is one short Hebrew sentence. Return one verdict per link id.`;

export async function linkMatch(body: Record<string, unknown>, deps: QaDeps = {}) {
  const pairs = (Array.isArray(body.pairs) ? body.pairs : []).slice(0, MAX_PAIRS).map((p) => {
    const o = (p ?? {}) as Record<string, unknown>;
    return {
      id: str(o.id, 20),
      linkText: str(o.linkText, 200),
      context: str(o.context, 300),
      targetTitle: str(o.targetTitle, 200),
      targetH1: str(o.targetH1, 200),
    };
  });
  if (pairs.length === 0) return { verdicts: [] };
  const chat = deps.chat ?? runChat;
  const result = await chat(
    {
      task: "drupal-tool.link-match",
      systemPrompt: LINK_MATCH_PROMPT,
      messages: [{ role: "user", content: JSON.stringify({ links: pairs }) }],
    },
    { toolId: TOOL_ID },
  );
  const parsed = parseJson<{ verdicts?: unknown[] }>(result.content);
  return { verdicts: Array.isArray(parsed.verdicts) ? parsed.verdicts : [], usage: result.usage };
}

const SPEC_PROMPT = `You compare a web page implementation spec (written by the content team, usually Hebrew) with the live page.

You get JSON: {"spec": "<the spec text>", "page": {"title","headings":[...],"blocks":[...],"links":[{"text","href"}],"images":[...]}}.

Find the spec's explicit requirements about the page that are NOT just body text to copy. For example: where a button or link must lead, which headings must exist and in what order, images, embedded videos, tables, contact details, dates, colours or emphasis. Ignore plain paragraphs of content (they are compared separately).

For each requirement (at most 30):
- "quote": the requirement, copied or closely paraphrased from the spec (Hebrew, short).
- "status": "met", "not_met" or "unclear".
- "evidence": one short Hebrew sentence pointing to what on the page shows it (or what is missing).

If the spec has no such requirements, return {"requirements": []}.`;

export async function specCompare(body: Record<string, unknown>, deps: QaDeps = {}) {
  const spec = str(body.spec, MAX_SPEC_CHARS);
  const page = body.page && typeof body.page === "object" ? body.page : {};
  const pageJson = JSON.stringify(page).slice(0, MAX_SPEC_CHARS);
  if (!spec.trim()) return { requirements: [] };
  const chat = deps.chat ?? runChat;
  const result = await chat(
    {
      task: "drupal-tool.spec-compare",
      systemPrompt: SPEC_PROMPT,
      messages: [{ role: "user", content: `{"spec": ${JSON.stringify(spec)}, "page": ${pageJson}}` }],
    },
    { toolId: TOOL_ID },
  );
  const parsed = parseJson<{ requirements?: unknown[] }>(result.content);
  return { requirements: Array.isArray(parsed.requirements) ? parsed.requirements : [], usage: result.usage };
}

// ---------------------------------------------------------------- dispatch

function aiFailureMessage(status: number): string {
  switch (status) {
    case 400:
      return "בקשת ה-AI נדחתה (400). ייתכן שהמשימה לא מוכרת לשרת: הפעילו מחדש את שרת הפיתוח.";
    case 401:
      return "מפתח ה-AI לא תקין (401). בדקו את OPENAI_API_KEY.";
    case 403:
      return "למפתח ה-AI אין הרשאה למודל (403). בדקו את הגדרות הפרויקט ב-OpenAI.";
    case 429:
      return "יותר מדי בקשות AI או שנגמרה המכסה (429). נסו שוב בעוד דקה.";
    default:
      return `בדיקת ה-AI נכשלה (${status}). פרטים ביומן השרת.`;
  }
}

export async function runQaAction(body: unknown, deps: QaDeps = {}): Promise<unknown> {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  try {
    switch (b.action) {
      case "fetch-page":
        return await fetchPage(b, deps);
      case "check-links":
        return await checkLinks(b, deps);
      case "proofread":
        return await proofread(b, deps);
      case "link-match":
        return await linkMatch(b, deps);
      case "spec-compare":
        return await specCompare(b, deps);
      default:
        throw new QaInputError("פעולה לא מוכרת.");
    }
  } catch (err) {
    if (err instanceof AIRequestError) {
      // The provider's reason stays in the server log; users get the status code.
      console.error(
        JSON.stringify({ event: "drupal_qa_ai_failed", action: b.action ?? null, status: err.status, message: err.message.slice(0, 300) }),
      );
      if (err.message.includes("OPENAI_API_KEY")) {
        throw new QaInputError("מפתח ה-AI (OPENAI_API_KEY) לא מוגדר בשרת, לכן הבדיקות שדורשות AI לא רצו.", 503);
      }
      throw new QaInputError(aiFailureMessage(err.status), err.status === 429 ? 429 : 502);
    }
    throw err;
  }
}
