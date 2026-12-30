/**
 * Structure edits in moodle_backup.xml.
 *
 * On restore Moodle ignores `<sequence>` in section.xml: it restores the activities
 * listed in moodle_backup.xml, in that order, and orders sections by `<number>`.
 */
import { encodeVfsText, escapeXmlText, patchXmlTagBody } from "./write";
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
  /** New activities; `activityOrder` places them within their section. */
  addedActivities?: { cmid: string; sectionId: string; module: string; title: string; inSubsection: boolean }[];
  /** New sections; `sectionOrder` places them. */
  addedSections?: { id: string; title: string }[];
  /** Activities that became another type: cmid → old and new module name. */
  convertedActivities?: Map<string, { from: string; to: string }>;
}

const activityBlock = (a: NonNullable<BackupManifestPatch["addedActivities"]>[number]) => `
        <activity>
          <moduleid>${a.cmid}</moduleid>
          <sectionid>${a.sectionId}</sectionid>
          <modulename>${a.module}</modulename>
          <title>${escapeXmlText(a.title)}</title>
          <directory>activities/${a.module}_${a.cmid}</directory>
          <insubsection>${a.inSubsection ? "1" : ""}</insubsection>
        </activity>`;

const sectionBlock = (s: { id: string; title: string }) => `
        <section>
          <sectionid>${s.id}</sectionid>
          <title>${escapeXmlText(s.title)}</title>
          <directory>sections/section_${s.id}</directory>
          <parentcmid></parentcmid>
          <modname></modname>
        </section>`;

/** Include the item, without user data. */
const settingBlocks = (level: "activity" | "section", name: string) =>
  [
    ["included", 1],
    ["userinfo", 0],
  ].map(
    ([setting, value]) => `
      <setting>
        <level>${level}</level>
        <${level}>${name}</${level}>
        <name>${name}_${setting}</name>
        <value>${value}</value>
      </setting>`
  );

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
      kept = kept.map((block) => {
        const type = patch.convertedActivities?.get(tagText(block, "moduleid"));
        if (!type) return block;
        const directory = `activities/${type.to}_${tagText(block, "moduleid")}`;
        const renamed = patchXmlTagBody(block, "modulename", type.to) ?? block;
        return patchXmlTagBody(renamed, "directory", directory) ?? renamed;
      });
      for (const added of patch.addedActivities ?? []) {
        const last = kept.map((b) => tagText(b, "sectionid")).lastIndexOf(added.sectionId);
        kept.splice(last === -1 ? kept.length : last + 1, 0, activityBlock(added));
      }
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
        [
          ...blocks.filter((b) => !removedSections.has(tagText(b, "sectionid"))),
          ...(patch.addedSections ?? []).map(sectionBlock),
        ],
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
  for (const [cmid, { from, to }] of patch.convertedActivities ?? []) {
    out = rewriteList(out, "settings", "setting", (blocks) =>
      blocks.map((b) =>
        tagText(b, "activity") === `${from}_${cmid}`
          ? b.replace(new RegExp(`>(\\s*)${from}_${cmid}(?=[_<\\s])`, "g"), `>$1${to}_${cmid}`)
          : b
      )
    );
  }
  const addedSettings = [
    ...(patch.addedSections ?? []).flatMap((s) => settingBlocks("section", `section_${s.id}`)),
    ...(patch.addedActivities ?? []).flatMap((a) => settingBlocks("activity", `${a.module}_${a.cmid}`)),
  ];
  if (addedSettings.length > 0) {
    out = rewriteList(out, "settings", "setting", (blocks) => [...blocks, ...addedSettings]);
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

/** Bring Moodle's optional `.ARCHIVE_INDEX` up to date after files were patched, added or removed. */
export function refreshArchiveIndex(vfs: MbzVfs): void {
  const index = vfsText(vfs, ".ARCHIVE_INDEX");
  if (!index) return;
  const listed = new Set([".ARCHIVE_INDEX"]);
  let mtime = "0";
  let lines = index.split("\n").flatMap((line) => {
    const [path, type, size, time] = line.split("\t");
    if (type !== "f" || !path) return [line];
    const data = vfs.get(path);
    if (!data) return [];
    listed.add(path);
    if (time) mtime = time;
    return size === String(data.length) ? [line] : [[path, type, data.length, time].join("\t")];
  });
  const before = index.split("\n").length;
  const added = [...vfs].filter(([path]) => !listed.has(path));
  const end = lines[lines.length - 1] === "" ? lines.length - 1 : lines.length;
  lines.splice(end, 0, ...added.map(([path, data]) => [path, "f", data.length, mtime].join("\t")));
  lines = lines.map((line, i) =>
    i === 0 ? line.replace(/(Count: )(\d+)/, (_m, label: string, n: string) => label + (Number(n) + lines.length - before)) : line
  );
  const next = lines.join("\n");
  if (next !== index) vfs.set(".ARCHIVE_INDEX", encodeVfsText(next));
}
