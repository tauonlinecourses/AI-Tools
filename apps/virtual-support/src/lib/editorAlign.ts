/**
 * Left/right alignment for the page editor (contenteditable).
 *
 * The browser's own justifyLeft/justifyRight commands write markup that
 * differs per browser, so alignment is set directly as `text-align` on the
 * blocks in the selection. The display sanitizer (docHtml.ts) keeps exactly
 * that style and nothing else.
 */

import { textAlignOf, type TextAlign } from "./docHtml";

/** Blocks the buttons align: paragraphs, headings, list items. */
const BLOCK_SELECTOR = "p, div, h1, h2, h3, h4, h5, h6, li, blockquote";

/** Nearest alignable block around `node`, inside `root` (not root itself). */
function closestBlock(node: Node | null, root: HTMLElement): HTMLElement | null {
  const start = node instanceof HTMLElement ? node : node?.parentElement ?? null;
  const block = start?.closest<HTMLElement>(BLOCK_SELECTOR) ?? null;
  return block && block !== root && root.contains(block) ? block : null;
}

/**
 * Blocks touched by `range`, innermost only (a list item, not also its list;
 * a paragraph inside a list item, not also the item).
 */
export function blocksInRange(root: HTMLElement, range: Range): HTMLElement[] {
  if (range.collapsed) {
    const block = closestBlock(range.startContainer, root);
    return block ? [block] : [];
  }
  const touched = Array.from(
    root.querySelectorAll<HTMLElement>(BLOCK_SELECTOR)
  ).filter((el) => range.intersectsNode(el));
  const innermost = touched.filter(
    (el) => !touched.some((other) => other !== el && el.contains(other))
  );
  if (innermost.length > 0) return innermost;
  const block = closestBlock(range.startContainer, root);
  return block ? [block] : [];
}

/** Set (or replace) the alignment of each block. */
export function applyTextAlign(blocks: HTMLElement[], align: TextAlign): void {
  for (const block of blocks) block.style.textAlign = align;
}

/** Alignment set on the block around `node`, or null when none is set. */
export function textAlignAt(node: Node | null, root: HTMLElement): TextAlign | null {
  let block = closestBlock(node, root);
  while (block) {
    const align = textAlignOf(block.getAttribute("style") ?? "", block.getAttribute("align"));
    if (align) return align;
    // A paragraph inside an aligned list item takes the item's alignment.
    block = closestBlock(block.parentElement, root);
  }
  return null;
}
