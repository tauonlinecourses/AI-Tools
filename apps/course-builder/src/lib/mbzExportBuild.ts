/**
 * Apply Course Builder edits to an extracted original .mbz (no Supabase, no DOM).
 * The original is mapped again exactly as on import; whatever still matches is left byte-for-byte.
 */
import {
  buildManifest,
  decodeAllSections,
  encodeVfsText,
  getTopLevelSections,
  patchActivityXmlField,
  patchBackupManifest,
  patchModuleSectionNumber,
  patchSectionName,
  patchSectionNumber,
  patchSectionSequence,
  patchSectionSummary,
  patchXmlTagBody,
  rebuildSequence,
  refreshArchiveIndex,
  unescapeXmlEntities,
  vfsText,
  type MbzVfs,
} from "@workspace/mbz-parser";
import { componentLabel } from "./componentCatalog";
import { componentsToMoodleHtml } from "./mbzExportHtml";
import { applyHvpEdits } from "./mbzExportHvp";
import { matchToOriginal, pinnedLast, sameComponents, type ComponentLike } from "./mbzExportMatch";
import { readH5pContent, stripHtml, type H5pContent } from "./mbzHvpMap";
import { mapMbzToCourse, type MappedPage } from "./mbzMap";
import {
  MBZ_PLUGINFILE_MAP_MOODLE_ID,
  pluginfileMapFromMeta,
} from "./mbzPluginfileUrls";
import type { ActivityBindingMeta, CourseMbzBinding, SectionBindingMeta } from "./mbzTypes";
import { isHomePage, type ComponentType, type CourseTree, type Page } from "./types";

export interface MbzExportInput {
  vfs: MbzVfs;
  bindings: CourseMbzBinding[];
  tree: CourseTree;
  /** Page id → components in page order. */
  componentsByPage: Map<string, ComponentLike[]>;
}

export interface MbzExportResult {
  vfs: MbzVfs;
  /** What the file will contain that the original did not (Hebrew). */
  changes: string[];
  /** Edits the file will not contain (Hebrew). */
  warnings: string[];
}

type SectionMeta = SectionBindingMeta & { bindingOnly?: boolean };

/** One Moodle item whose content sits on the shared CB home page. */
interface HomeSlice {
  name: string;
  original: ComponentLike[];
  current: ComponentLike[];
  /** Can take extra components (plain HTML body). */
  hostsNew: boolean;
  /** Writes the slice back, or null when its content is display-only. */
  write: ((components: ComponentLike[]) => void) | null;
  /** Removes the Moodle activity once all its components were deleted. */
  remove: (() => void) | null;
}

export function buildMbzExport(input: MbzExportInput): MbzExportResult {
  const { bindings, tree, componentsByPage } = input;
  const vfs: MbzVfs = new Map(input.vfs);
  const changes: string[] = [];
  const warnings: string[] = [];
  const changed = (text: string) => void changes.push(text);
  const warn = (text: string) => void (warnings.includes(text) || warnings.push(text));

  const manifest = decodeAllSections(
    buildManifest(input.vfs, { name: "original.mbz", sha1: "", sizeBytes: 0 }),
    input.vfs,
    new Map(),
    new Map()
  );
  const original = mapMbzToCourse(manifest, input.vfs);
  const originalByCmid = new Map<string, MappedPage>();
  const summaryBySection = new Map<string, MappedPage>();
  for (const page of original.pages) {
    if (page.fromSectionSummary) summaryBySection.set(page.binding.moodleId, page);
    else originalByCmid.set(page.binding.moodleId, page);
  }

  const mapBinding = bindings.find((b) => b.moodle_id === MBZ_PLUGINFILE_MAP_MOODLE_ID);
  const pluginfileMap = pluginfileMapFromMeta(mapBinding?.meta) ?? original.pluginfileMap;

  const sectionBindings = bindings.filter((b) => b.entity_kind === "section");
  const activityBindings = bindings.filter(
    (b) => b.entity_kind === "activity" && b.moodle_id !== MBZ_PLUGINFILE_MAP_MOODLE_ID
  );
  const pageById = new Map(tree.pages.map((p) => [p.id, p]));
  const homePage = tree.pages.find(isHomePage);
  const isHomeBinding = (b: CourseMbzBinding) => !!homePage && b.cb_id === homePage.id;

  const removedCmids = new Set<string>();
  const activityTitles = new Map<string, string>();
  const sectionTitles = new Map<string, string>();

  const sectionPath = (id: string) => `sections/section_${id}/section.xml`;
  const patchFile = (path: string, patch: (xml: string) => string): boolean => {
    const xml = vfsText(vfs, path);
    if (xml == null) return false;
    const next = patch(xml);
    if (next !== xml) vfs.set(path, encodeVfsText(next));
    return true;
  };

  // ── Activity content ─────────────────────────────────────────────────────

  const toHtml = (components: ComponentLike[], originalHtml: string, name: string): string => {
    const { html, unsupported } = componentsToMoodleHtml(components, {
      pluginfileMap,
      originalHtml,
    });
    for (const type of new Set(unsupported)) {
      warn(`"${name}": רכיב "${componentLabel(type)}" לא נכלל בקובץ. יש להוסיף אותו ישירות ב-Moodle.`);
    }
    return html;
  };

  let h5pContents: H5pContent[] | null = null;
  /** Every H5P activity in the original file; read once, only when a question was added. */
  const allH5pContents = () =>
    (h5pContents ??= manifest.activities
      .filter((a) => a.type === "hvp")
      .flatMap((a) => readH5pContent(vfsText(input.vfs, a.rawXmlPath) ?? "") ?? []));

  /** Write edited components into the activity's own XML. Returns true when something was written. */
  const writeActivity = (
    binding: CourseMbzBinding,
    before: ComponentLike[],
    current: ComponentLike[],
    name: string
  ): boolean => {
    if (sameComponents(before, current)) return false;
    const modtype = binding.modtype ?? "";
    const path = `${binding.activity_dir}/${modtype}.xml`;

    const writeHtml = (field: string, components: ComponentLike[]) =>
      patchFile(path, (xml) =>
        patchActivityXmlField(xml, field, toHtml(components, fieldHtml(xml, field), name))
      );

    if (modtype === "hvp") {
      const xml = vfsText(vfs, path);
      if (xml == null) return false;
      const originalIntro = before.slice(0, before.length - (readH5pContent(xml)?.parts.length ?? 0));
      const result = applyHvpEdits({ xml, originalIntro, current, others: allH5pContents });
      for (const text of result.warnings) warn(`"${name}": ${text}`);
      if (result.xml !== xml) vfs.set(path, encodeVfsText(result.xml));
      if (sameComponents(originalIntro, result.intro)) return result.xml !== xml;
      writeHtml("intro", result.intro);
      const intro = fieldHtml(vfsText(vfs, path) ?? "", "intro");
      if (/<iframe/i.test(intro) && !/<img/i.test(intro) && !stripHtml(intro)) {
        warn(`"${name}": Moodle לא מציג תיאור של H5P שיש בו רק סרטון. יש להוסיף מעל השאלות גם טקסט או תמונה.`);
      }
      return true;
    }

    if (modtype === "board") {
      const isBoard = (c: ComponentLike) => c.type === "notes_board";
      if (!sameComponents(before.filter(isBoard), current.filter(isBoard))) {
        warn(`"${name}": שינויים בעמודות לוח הפתקים לא נכללים בקובץ. הלוח המקורי נשמר.`);
      }
      const rest = current.filter((c) => !isBoard(c));
      if (sameComponents(before.filter((c) => !isBoard(c)), rest)) return false;
      return writeHtml("intro", rest);
    }

    if (modtype === "url" || modtype === "resource") {
      // Import adds one button for the link / file itself; it is not part of the description
      const mainIndex = before.length - 1;
      const main = before[mainIndex];
      const at = matchToOriginal(before, current).indexOf(mainIndex);
      const mainNow = at === -1 ? undefined : current[at];
      const rest = current.filter((_c, i) => i !== at);
      let written = false;

      if (modtype === "resource") {
        if (!mainNow || !main || !sameComponents([main], [mainNow])) {
          warn(`"${name}": שינוי או מחיקה של כפתור הקובץ לא נכללים בקובץ. הקובץ המצורף המקורי נשמר.`);
        }
      } else {
        const url = propOf(mainNow, "url");
        if (!url) {
          warn(`"${name}": הקישור נמחק, ולכן נשמר הקישור המקורי.`);
        } else if (url !== propOf(main, "url")) {
          written = patchFile(path, (xml) => patchActivityXmlField(xml, "externalurl", url));
        }
        if (propOf(mainNow, "imageUrl")) {
          warn(`"${name}": תמונת הכפתור לא נכללת בקובץ (ב-Moodle זו פעילות קישור).`);
        }
      }
      if (sameComponents(before.slice(0, -1), rest)) return written;
      return writeHtml("intro", rest) || written;
    }

    return writeHtml(binding.payload_field || (modtype === "label" ? "intro" : "content"), current);
  };

  // ── Lesson pages ─────────────────────────────────────────────────────────

  const lessonActivities = activityBindings.filter((b) => b.editable && !isHomeBinding(b));
  for (const binding of lessonActivities) {
    const page = pageById.get(binding.cb_id);
    const before = originalByCmid.get(binding.moodle_id);
    const name = page?.title ?? before?.title ?? binding.moodle_id;
    if (!page) {
      removedCmids.add(binding.moodle_id);
      changed(`נמחק: "${name}"`);
      continue;
    }
    if (!before || !binding.activity_dir) {
      warn(`"${name}": הפעילות לא נמצאה בקובץ המקורי ולכן לא עודכנה.`);
      continue;
    }
    if (page.title !== before.title) {
      patchFile(
        `${binding.activity_dir}/${binding.modtype}.xml`,
        (xml) => patchXmlTagBody(xml, "name", page.title) ?? xml
      );
      activityTitles.set(binding.moodle_id, page.title);
      changed(`שונה שם: "${before.title}" ← "${page.title}"`);
    }
    if (writeActivity(binding, before.components, componentsByPage.get(page.id) ?? [], name)) {
      changed(`עודכן תוכן: "${name}"`);
    }
  }

  // ── Home page (several Moodle items share one CB page) ────────────────────

  if (homePage) {
    const slices: (HomeSlice & { start: number })[] = [];
    for (const binding of sectionBindings) {
      const meta = binding.meta as unknown as SectionMeta;
      const before = summaryBySection.get(binding.moodle_id);
      if (!meta.mapsToHome || !before) continue;
      slices.push({
        start: meta.summaryComponentStart ?? 0,
        name: "עמוד ראשי",
        original: before.components,
        current: [],
        hostsNew: true,
        write: (components) => {
          patchFile(sectionPath(binding.moodle_id), (xml) =>
            patchSectionSummary(xml, toHtml(components, fieldHtml(xml, "summary"), "עמוד ראשי"))
          );
          changed("עודכן תוכן: העמוד הראשי");
        },
        remove: null,
      });
    }
    for (const binding of activityBindings.filter(isHomeBinding)) {
      const meta = binding.meta as unknown as ActivityBindingMeta;
      const before = originalByCmid.get(binding.moodle_id);
      if (!before) continue;
      const name = meta.originalName || before.title;
      slices.push({
        start: meta.componentStart ?? 0,
        name,
        original: before.components,
        current: [],
        hostsNew: binding.editable && (binding.modtype === "page" || binding.modtype === "label"),
        write: binding.editable
          ? (components) => {
              if (writeActivity(binding, before.components, components, name)) {
                changed(`עודכן תוכן בעמוד הראשי: "${name}"`);
              }
            }
          : null,
        remove: binding.editable
          ? () => {
              removedCmids.add(binding.moodle_id);
              changed(`נמחק מהעמוד הראשי: "${name}"`);
            }
          : null,
      });
    }
    slices.sort((a, b) => a.start - b.start);
    exportHomePage(slices, componentsByPage.get(homePage.id) ?? [], warn);
  }

  // ── Page order and deletions ──────────────────────────────────────────────

  const sectionById = new Map(manifest.sections.map((s) => [s.id, s]));
  const typeByCmid = new Map(manifest.activities.map((a) => [a.cmid, a.type]));
  const sequences = new Map(manifest.sections.map((s) => [s.id, s.activityRefs]));
  const removedSectionIds = new Set<string>();

  for (const binding of sectionBindings) {
    const section = sectionById.get(binding.moodle_id);
    if (!section) continue;
    const own = lessonActivities.filter((b) => section.activityRefs.includes(b.moodle_id));
    const alive = own
      .map((b) => ({ cmid: b.moodle_id, page: pageById.get(b.cb_id) }))
      .filter((x): x is { cmid: string; page: Page } => !!x.page)
      .sort((a, b) => a.page.position - b.page.position);
    sequences.set(
      section.id,
      rebuildSequence({
        orderedEditableCmids: alive.map((x) => x.cmid),
        originalSequence: section.activityRefs,
        removedEditableCmids: removedCmids,
        editableCmidSet: new Set(own.map((b) => b.moodle_id)),
      })
    );
  }

  /** Drop subsection folders that deletions emptied; true when the section itself is now empty. */
  const pruneEmptyFolders = (sectionId: string): boolean => {
    const rest = (sequences.get(sectionId) ?? []).filter((cmid) => {
      if (typeByCmid.get(cmid) !== "subsection") return true;
      const inner = manifest.sections.find((s) => s.delegatedBy === cmid);
      const had = inner?.activityRefs.length ?? 0;
      if (!inner || had === 0 || !pruneEmptyFolders(inner.id)) return true;
      removedCmids.add(cmid);
      removedSectionIds.add(inner.id);
      return false;
    });
    sequences.set(sectionId, rest);
    return rest.length === 0;
  };
  const topLevel = getTopLevelSections(manifest);
  for (const section of topLevel) pruneEmptyFolders(section.id);

  // ── Lessons ───────────────────────────────────────────────────────────────

  const originalLessonTitle = new Map(original.sections.map((s) => [s.moodleId, s.title]));
  const lessonBindings = topLevel.flatMap((section) => {
    const binding = sectionBindings.find((b) => b.moodle_id === section.id);
    const meta = binding?.meta as unknown as SectionMeta | undefined;
    return binding && !meta?.mapsToHome && !meta?.bindingOnly ? [binding] : [];
  });
  const lessonById = new Map(tree.sections.map((s) => [s.id, s]));
  const kept: string[] = [];

  for (const binding of lessonBindings) {
    const id = binding.moodle_id;
    const lesson = lessonById.get(binding.cb_id);
    const before = originalLessonTitle.get(id) ?? "";
    if (!lesson) {
      if ((sequences.get(id) ?? []).length === 0) {
        removedSectionIds.add(id);
        changed(`נמחק שיעור: "${before}"`);
      } else {
        kept.push(id);
        warn(
          `השיעור "${before}" נמחק, אבל יישאר ב-Moodle עם פעילויות שלא מוצגות כאן (כמו פורום או מטלה).`
        );
      }
      continue;
    }
    // Older imports saved Moodle's "no name" marker as the title
    if (lesson.title !== before && lesson.title !== "$@NULL@$") {
      patchFile(sectionPath(id), (xml) => patchSectionName(xml, lesson.title));
      sectionTitles.set(id, lesson.title);
      changed(`שונה שם שיעור: "${before}" ← "${lesson.title}"`);
    }
    const current = tree.pages
      .filter((p) => p.section_id === lesson.id)
      .sort((a, b) => a.position - b.position);
    const cmidByPage = new Map(lessonActivities.map((b) => [b.cb_id, b.moodle_id]));
    const wanted = current.flatMap((p) => cmidByPage.get(p.id) ?? []);
    const exported = flattenSection(id, sequences, manifest.sections).filter((c) => wanted.includes(c));
    if (wanted.join() !== exported.join()) {
      warn(`"${lesson.title}": חלק מסדר העמודים לא נשמר, כי אי אפשר להעביר עמודים אל תת-נושא או ממנו.`);
    }
    if (reordered(flattenSection(id, null, manifest.sections), exported)) {
      changed(`שונה סדר העמודים: "${lesson.title}"`);
    }
  }

  const originalLessons = lessonBindings.map((b) => b.moodle_id);
  const remaining = originalLessons.filter((id) => !removedSectionIds.has(id));
  const live = [...lessonBindings]
    .filter((b) => lessonById.has(b.cb_id))
    .sort((a, b) => lessonById.get(a.cb_id)!.position - lessonById.get(b.cb_id)!.position)
    .map((b) => b.moodle_id);
  const lessonsMoved = reordered(remaining.filter((id) => !kept.includes(id)), live);
  const finalLessons = lessonsMoved ? [...live, ...kept] : remaining;
  if (lessonsMoved) changed("שונה סדר השיעורים");

  if (lessonsMoved || remaining.length < originalLessons.length) {
    const numbers = originalLessons.map((id) => sectionById.get(id)!.number).sort((a, b) => a - b);
    finalLessons.forEach((id, i) => {
      const number = numbers[i]!;
      if (sectionById.get(id)!.number === number) return;
      patchFile(sectionPath(id), (xml) => patchSectionNumber(xml, number));
      for (const cmid of sequences.get(id) ?? []) {
        patchFile(`activities/${typeByCmid.get(cmid)}_${cmid}/module.xml`, (xml) =>
          patchModuleSectionNumber(xml, number)
        );
      }
    });
  }

  for (const [id, sequence] of sequences) {
    if (sequence.join() === sectionById.get(id)!.activityRefs.join()) continue;
    patchFile(sectionPath(id), (xml) => patchSectionSequence(xml, sequence));
  }
  patchFile("moodle_backup.xml", (xml) =>
    patchBackupManifest(xml, {
      activityOrder: sequences,
      sectionOrder: finalLessons,
      removedCmids,
      removedSectionIds,
      activityTitles,
      sectionTitles,
    })
  );

  // ── What has no place in the original backup ──────────────────────────────

  const boundSections = new Set(sectionBindings.map((b) => b.cb_id));
  const boundPages = new Set(activityBindings.map((b) => b.cb_id));
  for (const lesson of tree.sections) {
    if (!boundSections.has(lesson.id)) warn(`שיעור חדש לא נכלל בקובץ: "${lesson.title}"`);
    if (lesson.opens_at || lesson.assignments_due_at) {
      warn(`"${lesson.title}": תאריכי הפתיחה וההגשה לא נכללים בקובץ.`);
    }
  }
  for (const page of tree.pages) {
    if (!isHomePage(page) && !boundPages.has(page.id)) {
      warn(`עמוד חדש לא נכלל בקובץ: "${page.title}"`);
    }
  }
  if (removedCmids.size > 0 && linksToRemoved(vfs, removedCmids, typeByCmid)) {
    warn("יש עמודים עם קישור לפעילות שנמחקה. הקישורים האלה לא יעבדו ב-Moodle.");
  }

  refreshArchiveIndex(vfs);
  return { vfs, changes, warnings };
}

/** Give every home-page component back to the Moodle item it came from. */
function exportHomePage(
  slices: HomeSlice[],
  current: ComponentLike[],
  warn: (text: string) => void
): void {
  const flat = slices.flatMap((slice) => slice.original.map((component) => ({ slice, component })));
  const origins = matchToOriginal(
    flat.map((f) => f.component),
    current,
    { inPlace: true }
  );
  const owners = origins.map((i) => (i === -1 ? undefined : flat[i]!.slice));

  current.forEach((component, at) => {
    // A new component joins the closest item with an HTML body, looking up the page first
    const owner =
      owners[at] ??
      owners.slice(0, at).reverse().find((s) => s?.hostsNew) ??
      owners.slice(at + 1).find((s) => s?.hostsNew) ??
      slices.find((s) => s.hostsNew);
    if (!owner) {
      warn(`עמוד ראשי: רכיב "${componentLabel(component.type as ComponentType)}" חדש לא נכלל בקובץ.`);
      return;
    }
    owners[at] = owner;
    owner.current.push(component);
  });

  const placed = current.filter((_c, i) => owners[i]);
  const exported = slices.flatMap((s) => s.current);
  if (pinnedLast(placed).some((c, i) => c !== pinnedLast(exported)[i])) {
    warn("עמוד ראשי: חלק מסדר הרכיבים לא נשמר, כי הם שייכים לפעילויות Moodle נפרדות.");
  }

  for (const slice of slices) {
    if (sameComponents(slice.original, slice.current)) continue;
    if (!slice.write) {
      warn(`עמוד ראשי: שינויים ב"${slice.name}" לא נכללים בקובץ. התוכן המקורי נשמר.`);
    } else if (slice.current.length === 0 && slice.remove) {
      slice.remove();
    } else {
      slice.write(slice.current);
    }
  }
}

function propOf(component: ComponentLike | undefined, key: string): string {
  const value = (component?.props as Record<string, unknown> | undefined)?.[key];
  return typeof value === "string" ? value.trim() : "";
}

function fieldHtml(xml: string, field: string): string {
  const body = xml.match(new RegExp(`<${field}(?:\\s[^>]*)?>([\\s\\S]*?)</${field}>`, "i"))?.[1];
  return unescapeXmlEntities(body ?? "");
}

/** Activity cmids as a student meets them, with subsection contents in place. */
function flattenSection(
  sectionId: string,
  sequences: Map<string, string[]> | null,
  sections: { id: string; delegatedBy: string | null; activityRefs: string[] }[]
): string[] {
  const refs = sequences?.get(sectionId) ?? sections.find((s) => s.id === sectionId)?.activityRefs;
  return (refs ?? []).flatMap((cmid) => {
    const inner = sections.find((s) => s.delegatedBy === cmid);
    return inner ? flattenSection(inner.id, sequences, sections) : [cmid];
  });
}

/** True when the ids that remain are no longer in their original order. */
function reordered(before: string[], after: string[]): boolean {
  const remaining = new Set(after);
  return before.filter((id) => remaining.has(id)).join() !== after.join();
}

function linksToRemoved(
  vfs: MbzVfs,
  removed: ReadonlySet<string>,
  typeByCmid: Map<string, string>
): boolean {
  const removedDirs = [...removed].map((cmid) => `activities/${typeByCmid.get(cmid)}_${cmid}/`);
  for (const path of vfs.keys()) {
    const isContent = /^activities\/([a-z0-9]+)_\d+\/\1\.xml$/i.test(path) || /\/section\.xml$/.test(path);
    if (!isContent || removedDirs.some((dir) => path.startsWith(dir))) continue;
    for (const [, id] of (vfsText(vfs, path) ?? "").matchAll(/\$@[A-Z0-9]+VIEWBYID\*(\d+)@\$/g)) {
      if (removed.has(id!)) return true;
    }
  }
  return false;
}
