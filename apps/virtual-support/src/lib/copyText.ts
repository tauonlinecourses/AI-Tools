/**
 * Plain text of an answer for the copy button: the answer content only,
 * without citation markers ("[1]") or web addresses. A Markdown link keeps
 * its text ("[the form](https://…)" → "the form"); a bare URL is dropped.
 */

import { splitLinks } from "./links";

export function answerCopyText(answer: string): string {
  const withoutCitations = answer.replace(/\[\d+\]/g, "");
  const text = splitLinks(withoutCitations)
    .map((seg) => (seg.type === "text" ? seg.text : seg.label ?? ""))
    .join("");

  return text
    .split("\n")
    .map((line) =>
      line
        // "word [1]." left "word ." behind; also tidies a dropped URL's gap.
        .replace(/[ \t]+([.,;:!?…)])/g, "$1")
        .replace(/[ \t]{2,}/g, " ")
        .trimEnd()
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
