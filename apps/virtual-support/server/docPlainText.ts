/**
 * Server-side HTML → plain text (no DOM). Used for chunking/embedding.
 */

import { createHash } from "node:crypto";

/** Marks a table-cell end while converting; becomes " | " between cells. */
const CELL_END = "\u001F";

/**
 * A link as plain text: "text (url)" for web links, the address for mailto
 * links, and just the text for anything else (anchors, javascript:, relative).
 */
function linkToText(href: string, innerHtml: string): string {
  const text = innerHtml.replace(/<[^>]+>/g, "").trim();
  const url = href.trim();
  if (/^mailto:/i.test(url)) {
    const email = url.slice("mailto:".length).split("?")[0]!;
    return !email || text.includes(email) ? text : text ? `${text} (${email})` : email;
  }
  if (/^https?:\/\//i.test(url)) {
    return !text || text === url ? url : `${text} (${url})`;
  }
  return text;
}

export type PlainTextOptions = {
  /**
   * Keep link addresses as "text (url)". On for the page text the answer
   * model reads, so it can hand links to the user. Off for search chunks,
   * where URL pieces ("tau", "ac", "il") would only add keyword noise.
   */
  keepLinks?: boolean;
};

export function htmlToPlainText(html: string, options: PlainTextOptions = {}): string {
  if (!html.trim()) return "";
  const withLinks = options.keepLinks
    ? html.replace(
        /<a\b[^>]*?\bhref\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi,
        (_m, _q: string, href: string, inner: string) => linkToText(href, inner)
      )
    : html;
  return withLinks
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|tr|blockquote)>/gi, "\n")
    .replace(/<\/t[dh]>/gi, CELL_END)
    .replace(/<img[^>]*alt=["']([^"']*)["'][^>]*>/gi, " $1 ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    // Table cells: no separator at a row's start/end, one " | " between cells.
    .replace(/[ \t]*\u001F[ \t]*/g, CELL_END)
    .replace(/^\u001F+|\u001F+$/gm, "")
    .replace(/\u001F+/g, " | ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export const CHUNK_SIZE = 1200;
export const CHUNK_OVERLAP = 200;
/**
 * Longest piece a single line is cut into. Leaves room for the overlap and a
 * separator, so overlap + piece always fits in one chunk.
 */
const MAX_PIECE = CHUNK_SIZE - CHUNK_OVERLAP - 2;

/** A line (or part of a long line) and what joins it to the piece before. */
type Piece = { sep: string; text: string };

/** Cut a long line at spaces; hard-cut only when there is no space nearby. */
function splitAtWords(line: string, max: number): string[] {
  const parts: string[] = [];
  let rest = line;
  while (rest.length > max) {
    let cut = rest.lastIndexOf(" ", max);
    if (cut < max / 2) cut = max;
    parts.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}

/**
 * Lines are the units: the editor saves each line as its own block, so most
 * pages have single line breaks and few blank lines. Blank lines are kept as
 * paragraph breaks ("\n\n") inside chunks.
 */
function toPieces(text: string): Piece[] {
  const pieces: Piece[] = [];
  let afterBlank = false;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) {
      afterBlank = true;
      continue;
    }
    splitAtWords(line, MAX_PIECE).forEach((part, i) => {
      pieces.push({ sep: i > 0 ? " " : afterBlank ? "\n\n" : "\n", text: part });
    });
    afterBlank = false;
  }
  return pieces;
}

function joinPieces(pieces: Piece[]): string {
  return pieces.map((p, i) => (i === 0 ? p.text : p.sep + p.text)).join("");
}

/**
 * The end of a finished chunk, repeated at the start of the next one: whole
 * lines that fit in CHUNK_OVERLAP, or else the last words of the last line.
 */
function overlapTail(pieces: Piece[]): Piece[] {
  const tail: Piece[] = [];
  let len = 0;
  for (let i = pieces.length - 1; i >= 0; i -= 1) {
    const piece = pieces[i]!;
    const add = piece.text.length + (tail.length > 0 ? tail[0]!.sep.length : 0);
    if (len + add > CHUNK_OVERLAP) break;
    tail.unshift(piece);
    len += add;
  }
  if (tail.length > 0) return tail;

  const last = pieces[pieces.length - 1]!.text.slice(-CHUNK_OVERLAP);
  const space = last.indexOf(" ");
  const words = (space >= 0 ? last.slice(space + 1) : last).trim();
  return words ? [{ sep: "", text: words }] : [];
}

/**
 * Split plain text into overlapping chunks of at most CHUNK_SIZE chars.
 * Chunks break between lines; a line longer than a chunk is cut between words.
 */
export function chunkPlainText(text: string): string[] {
  const chunks: string[] = [];
  let current: Piece[] = [];
  let len = 0;

  for (const piece of toPieces(text)) {
    if (current.length > 0 && len + piece.sep.length + piece.text.length > CHUNK_SIZE) {
      chunks.push(joinPieces(current));
      current = overlapTail(current);
      len = joinPieces(current).length;
    }
    len += current.length > 0 ? piece.sep.length + piece.text.length : piece.text.length;
    current.push(piece);
  }

  if (current.length > 0) chunks.push(joinPieces(current));
  return chunks;
}

/**
 * Chunks for one page. The title goes in front of the text once, so it is in
 * the first chunk. (Repeating it in every chunk was tried as chunker v3 and
 * scored worse on the eval set: 38/46 vs 40/46.)
 * A page with no text is indexed by its title alone.
 */
export function chunkDocument(title: string, plainText: string): string[] {
  const heading = title.trim();
  const text = plainText.trim();
  if (!text) return heading ? [heading] : [];
  return chunkPlainText(heading ? `${heading}\n\n${text}` : text);
}

/** Chunk text without the title line in front (only the first chunk has it). */
export function stripChunkTitle(content: string, title: string): string {
  const prefix = `${title.trim()}\n\n`;
  return title.trim() && content.startsWith(prefix) ? content.slice(prefix.length) : content;
}

export function documentContentHash(title: string, body: string): string {
  return createHash("sha256")
    .update(`${title.trim()}\n\n${body.trim()}`, "utf8")
    .digest("hex");
}

/**
 * Bump when text extraction or chunking changes: stored chunks then no longer
 * match, so the next indexDocument call rebuilds them instead of skipping.
 * v4 chunks the same way as v2; it only exists to replace the v3 chunks.
 */
export const CHUNKER_VERSION = 4;

/** Hash stored on doc_chunks: page content plus the chunker version. */
export function chunkIndexHash(title: string, body: string): string {
  return createHash("sha256")
    .update(`chunker-v${CHUNKER_VERSION}\n${documentContentHash(title, body)}`, "utf8")
    .digest("hex");
}
