/**
 * Structure edits in moodle_backup.xml.
 *
 * On restore Moodle ignores `<sequence>` in section.xml: it restores the activities
 * listed in moodle_backup.xml, in that order, and orders sections by `<number>`.
 */
import { encodeVfsText, patchXmlTagBody } from "./write";
import { vfsText } from "./extract";
import type { MbzVfs } from "./types";

export interface BackupManifestPatch {
  /** Moodle section id → its activity cmids in the new order. */
  activityOrder?: Map<string, string[]>;
  /** Section ids in the new order; ids not listed keep their slot. */
  sectionOrder?: string[];
  removedCmids?: ReadonlySet<string>;
  removedSectionIds?: ReadonlySet<string>;
  /** Titles shown on Moodle's restore screens. */
  activityTitles?: Map<string, string>;
  sectionTitles?: Map<string, string>;
}

const tagText = (block: string, tag: string): string =>
  block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1]?.trim() ?? "";

/** Refill the slots of the listed keys in the given order; everything else stays put. */
function reorderInSlots<T>(items: T[], keyOf: (item: T) => string, order: string[]): T[] {
  const byKey = new Map(items.map((item) => [keyOf(item), item]));
  const wanted = order.filter((key) => byKey.has(key));
  const listed = new Set(wanted);
  let next = 0;
  return items.map((item) => (listed.has(keyOf(item)) ? byKey.get(wanted[next++]!)! : item));
}

/** Rewrite one `<list>` of `<item>` blocks, keeping the original whitespace when unchanged. */
function rewriteList(
  xml: string,
  list: string,
  item: string,
  edit: (blocks: string[]) => string[]
): string {
  const listRe = new RegExp(`(<${list}>)([\\s\\S]*?)(</${list}>)`);
  const itemRe = new RegExp(`\\s*<${item}>[\\s\\S]*?</${item}>`, "g");
  return xml.replace(listRe, (_m, open: string, body: string, close: string) => {
    const tail = body.match(/\s*$/)?.[0] ?? "";
    return open + edit(body.match(itemRe) ?? []).join("") + tail + close;
  });
}

export function patchBackupManifest(xml: string, patch: BackupManifestPatch): string {
  const removedCmids = patch.removedCmids ?? new Set<string>();
  const removedSections = patch.removedSectionIds ?? new Set<string>();
  /** Names used by `<settings>`, e.g. `page_12` / `section_3`. */
  const removedNames = new Set([...removedSections].map((id) => `section_${id}`));

  const retitle = (block: string, title: string | undefined) =>
    title === undefined ? block : patchXmlTagBody(block, "title", title) ?? block;

  // Activity and section lists live in <contents>; <settings> reuses the same tag names.
  let out = xml.replace(/<contents>[\s\S]*?<\/contents>/, (contents) => {
    let next = rewriteList(contents, "activities", "activity", (blocks) => {
      let kept = blocks.filter((block) => {
        const cmid = tagText(block, "moduleid");
        if (!removedCmids.has(cmid)) return true;
        removedNames.add(`${tagText(block, "modulename")}_${cmid}`);
        return false;
      });
      for (const [sectionId, order] of patch.activityOrder ?? []) {
        const inSection = new Set(
          kept
            .filter((b) => tagText(b, "sectionid") === sectionId)
            .map((b) => tagText(b, "moduleid"))
        );
        kept = reorderInSlots(
          kept,
          (b) => tagText(b, "moduleid"),
          order.filter((cmid) => inSection.has(cmid))
        );
      }
      return kept.map((b) => retitle(b, patch.activityTitles?.get(tagText(b, "moduleid"))));
    });
    next = rewriteList(next, "sections", "section", (blocks) =>
      reorderInSlots(
        blocks.filter((b) => !removedSections.has(tagText(b, "sectionid"))),
        (b) => tagText(b, "sectionid"),
        patch.sectionOrder ?? []
      ).map((b) => retitle(b, patch.sectionTitles?.get(tagText(b, "sectionid"))))
    );
    return next;
  });

  // Moodle crashes on a setting whose activity or section is no longer listed.
  if (removedNames.size > 0) {
    out = rewriteList(out, "settings", "setting", (blocks) =>
      blocks.filter(
        (b) =>
          !removedNames.has(tagText(b, "activity")) && !removedNames.has(tagText(b, "section"))
      )
    );
  }
  return out;
}

function patchNumber(xml: string, tag: string, value: number): string {
  const patched = patchXmlTagBody(xml, tag, String(value));
  if (patched == null) throw new Error(`Could not find <${tag}> to patch`);
  return patched;
}

/** Patch <number> in section.xml — the section's position in the restored course. */
export function patchSectionNumber(xml: string, value: number): string {
  return patchNumber(xml, "number", value);
}

/** Patch <sectionnumber> in an activity's module.xml. */
export function patchModuleSectionNumber(xml: string, value: number): string {
  return patchNumber(xml, "sectionnumber", value);
}

/** Update file sizes in Moodle's optional `.ARCHIVE_INDEX` after files were patched. */
export function refreshArchiveIndex(vfs: MbzVfs): void {
  const index = vfsText(vfs, ".ARCHIVE_INDEX");
  if (!index) return;
  const next = index
    .split("\n")
    .map((line) => {
      const [path, type, size, mtime] = line.split("\t");
      const data = type === "f" && path ? vfs.get(path) : undefined;
      if (!data || size === String(data.length)) return line;
      return [path, type, data.length, mtime].join("\t");
    })
    .join("\n");
  if (next !== index) vfs.set(".ARCHIVE_INDEX", encodeVfsText(next));
}
