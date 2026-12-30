/**
 * Apply Course Builder edits to an extracted original .mbz (no Supabase, no DOM).
 * The original is mapped again exactly as on import; whatever still matches is left byte-for-byte.
 */
import {
  activityContextId,
  addGradeItem,
  buildManifest,
  convertActivity,
  createActivity,
  createSection,
  decodeAllSections,
  encodeVfsText,
  escapeXmlText,
  getTopLevelSections,
  idAllocator,
  linkSharedFiles,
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
  type CreatableModule,
  type FileUse,
  type MbzVfs,
} from "@workspace/mbz-parser";
import { componentLabel } from "./componentCatalog";
import { componentsToMoodleHtml } from "./mbzExportHtml";
import { applyHvpEdits, pickContainer } from "./mbzExportHvp";
import {
  componentKey,
  matchToOriginal,
  pinnedLast,
  sameComponents,
  type ComponentLike,
} from "./mbzExportMatch";
import { H5P_NOTE, readH5pContent, stripHtml, type H5pContent } from "./mbzHvpMap";
import { PLACEHOLDER_IMAGES } from "./mbzPlaceholderImages";
import { UNTITLED_COLUMN, mapMbzToCourse, type MappedPage } from "./mbzMap";
import {
  MBZ_PLUGINFILE_MAP_MOODLE_ID,
  pluginfileMapFromMeta,
  pluginfileRefScore,
} from "./mbzPluginfileUrls";
import type { ActivityBindingMeta, CourseMbzBinding, SectionBindingMeta } from "./mbzTypes";
import {
  ACTIVITY_TYPES,
  isHomePage,
  type BlockProps,
  type ComponentType,
  type CourseTree,
  type Page,
} from "./types";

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

/** A lesson page that has no Moodle activity yet. */
interface NewPage {
  page: Page;
  components: ComponentLike[];
  module: CreatableModule;
  cmid: string;
}

const PAGE_FIELDS = `    <contentformat>1</contentformat>
    <legacyfiles>0</legacyfiles>
    <legacyfileslast>$@NULL@$</legacyfileslast>
    <display>5</display>
    <displayoptions>a:2:{s:10:"printintro";s:1:"0";s:17:"printlastmodified";s:1:"1";}</displayoptions>
    <revision>1</revision>`;

type ActivityModule = Exclude<CreatableModule, "page">;

const ACTIVITY_MODULES: [ComponentType, ActivityModule][] = [
  ["question", "hvp"],
  ["forum", "forum"],
  ["notes_board", "board"],
  ["word_cloud", "wordcloud"],
];

/** How the summary names a new page, and what an existing page turned into. */
const MODULE_TEXT: Record<ActivityModule, { withIt: string; added: string; became: string }> = {
  hvp: { withIt: "עם שאלות (H5P)", added: "נוספו שאלות", became: "לפעילות H5P" },
  forum: { withIt: "עם פורום", added: "נוסף פורום", became: "לפורום" },
  board: { withIt: "עם לוח פתקים", added: "נוסף לוח פתקים", became: "ללוח פתקים" },
  wordcloud: { withIt: "עם ענן מילים", added: "נוסף ענן מילים", became: "לענן מילים" },
};

/** A page holds one kind of activity, which decides what it is in Moodle. */
function moduleFor(components: ComponentLike[]): CreatableModule {
  return ACTIVITY_MODULES.find(([type]) => components.some((c) => c.type === type))?.[1] ?? "page";
}

const isActivity = (c: ComponentLike) => ACTIVITY_TYPES.has(c.type as ComponentType);

/** Settings of a new board when the course has none to copy: as TAU's boards, but not graded. */
const BOARD_SETTINGS = {
  hidename: "0",
  background_color: "",
  addrating: "0",
  hideheaders: "0",
  sortby: "3",
  userscanedit: "0",
  singleusermode: "0",
  enableblanktarget: "0",
  embed: "0",
  notesvisibility: "0",
  anonymity: "1",
  grade: "0.00000",
  completionany: "0",
  completionnotes: "0",
};

/** Settings of a new word cloud when the course has none to copy: as TAU's word clouds. */
const WORD_CLOUD_SETTINGS = {
  usemonocolor: "1",
  monocolor: "1",
  monocolorhex: "000000",
  visibility: "0",
  completionsubmits: "0",
};

const xmlLines = (fields: Record<string, string | number>) =>
  Object.entries(fields).map(([tag, value]) => `    <${tag}>${value}</${tag}>`);

/** Component types with no Moodle content to create from here. */
const NOT_EXPORTED: ReadonlySet<string> = new Set([
  "interactive_video",
]);

const SCRIPT_RE = /<script\b[\s\S]*?<\/script>/gi;

/** Import and export may write a file name in the code differently: `%28` or `(`. */
const comparableCode = (script: string) =>
  script
    .replace(/%[0-9a-f]{2}/gi, (code) => (code < "%80" ? decodeURIComponent(code) : code.toUpperCase()))
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, "");

/** Write column titles into board.xml, by position. Students' notes stay in their columns. */
function patchBoardColumns(xml: string, titles: string[]): string {
  let at = 0;
  return xml.replace(
    /(<column\b[^>]*>[\s\S]*?<name>)([\s\S]*?)(<\/name>)/g,
    (whole, start: string, raw: string, end: string) => {
      const name = unescapeXmlEntities(raw.trim());
      // Import skips columns without a name
      if (!name || name === "$@NULL@$" || at >= titles.length) return whole;
      const title = titles[at++]?.trim() || UNTITLED_COLUMN;
      return title === name ? whole : `${start}${escapeXmlText(title)}${end}`;
    }
  );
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

  /** Media and buttons without an address yet → the pages they are on. */
  const emptyOn = new Map<ComponentType, Set<string>>();

  const toHtml = (components: ComponentLike[], originalHtml: string, name: string): string => {
    const { html, unsupported, linkedOnly, empty } = componentsToMoodleHtml(components, {
      pluginfileMap,
      originalHtml,
    });
    for (const type of new Set(empty)) {
      emptyOn.set(type, (emptyOn.get(type) ?? new Set()).add(name));
    }
    for (const type of new Set(linkedOnly)) {
      warn(`"${name}": אי אפשר להציג את ה${componentLabel(type)} בתוך העמוד לפי הכתובת שהוזנה, ולכן יופיע קישור במקום.`);
    }
    for (const type of new Set(unsupported)) {
      warn(`"${name}": רכיב "${componentLabel(type)}" לא נכלל בקובץ. יש להוסיף אותו ישירות ב-Moodle.`);
    }
    // Course Builder does not show code, so an edit must not silently remove it
    const scripts = originalHtml.match(SCRIPT_RE) ?? [];
    if (scripts.length === 0) return html;
    warn(`"${name}": בעמוד המקורי יש קוד שלא מוצג כאן. הוא נשמר, וכדאי לבדוק את העמוד ב-Moodle.`);
    const missing = [...scripts];
    const kept = html.replace(SCRIPT_RE, (script) => {
      const at = missing.findIndex((s) => comparableCode(s) === comparableCode(script));
      return at === -1 ? script : missing.splice(at, 1)[0]!;
    });
    return [kept, ...missing].join("\n");
  };

  let h5pContents: H5pContent[] | null = null;
  /** Every H5P activity in the original file; read once, only when a question was added. */
  const allH5pContents = () =>
    (h5pContents ??= manifest.activities
      .filter((a) => a.type === "hvp")
      .flatMap((a) => readH5pContent(vfsText(input.vfs, a.rawXmlPath) ?? "") ?? []));

  /** Activity folders whose HTML was written; they may use files of other activities. */
  const written = new Set<string>();
  const writtenSummaries = new Set<string>();

  const warnHiddenIntro = (html: string, name: string) => {
    if (/<iframe/i.test(html) && !/<img/i.test(html) && !stripHtml(html)) {
      warn(`"${name}": Moodle לא מציג תיאור של H5P שיש בו רק סרטון. יש להוסיף מעל השאלות גם טקסט או תמונה.`);
    }
  };

  // ── New activities ───────────────────────────────────────────────────────

  const newCmid = idAllocator(manifest.activities.map((a) => a.cmid));
  const newSectionId = idAllocator(manifest.sections.map((s) => s.id));
  // Instance, context and grade item ids are counted apart from each other, so one row serves all three
  const newRowId = idAllocator([]);
  const convertedActivities = new Map<string, { from: string; to: string }>();

  /** An activity of this type to copy settings from, preferably in the same section. */
  const similarDir = (module: CreatableModule, sectionId?: string): string | null => {
    const same = manifest.activities.filter((a) => a.type === module);
    const inSection = manifest.sections.find((s) => s.id === sectionId)?.activityRefs ?? [];
    const found = same.find((a) => inSection.includes(a.cmid)) ?? same[0];
    return found ? found.rawXmlPath.replace(/\/[^/]+$/, "") : null;
  };

  /** hvp.xml fields for a page with questions. `intro` overrides the HTML above the questions. */
  const hvpFields = (
    name: string,
    cmid: string,
    components: ComponentLike[],
    intro: string | null,
    originalHtml = ""
  ): string => {
    const like = similarDir("hvp");
    const likeXml = like ? vfsText(input.vfs, `${like}/hvp.xml`) : null;
    const copied = (tag: string, fallback: string) =>
      likeXml?.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1] ?? fallback;
    const [, machine, major, minor] = pickContainer(components, allH5pContents()).match(
      /^(\S+) (\d+)\.(\d+)$/
    )!;
    const now = Math.floor(Date.now() / 1000);
    const xml = `    <name>${escapeXmlText(name)}</name>
    <machine_name>${machine}</machine_name>
    <major_version>${major}</major_version>
    <minor_version>${minor}</minor_version>
    <intro></intro>
    <introformat>1</introformat>
    <json_content>{&quot;content&quot;:[]}</json_content>
    <embed_type>div</embed_type>
    <disable>${copied("disable", "15")}</disable>
    <content_type>$@NULL@$</content_type>
    <source>$@NULL@$</source>
    <year_from>$@NULL@$</year_from>
    <year_to>$@NULL@$</year_to>
    <license_version>$@NULL@$</license_version>
    <changes>[]</changes>
    <license_extras>$@NULL@$</license_extras>
    <author_comments>$@NULL@$</author_comments>
    <slug>page-${cmid}</slug>
    <timecreated>${now}</timecreated>
    <timemodified>${now}</timemodified>
    <authors>[]</authors>
    <license>U</license>
    <completionpass>0</completionpass>
    <grade>${copied("grade", "100")}</grade>
    <content_user_data>
    </content_user_data>`;
    const result = applyHvpEdits({ xml, originalIntro: [], current: components, others: allH5pContents });
    for (const text of result.warnings) warn(`"${name}": ${text}`);
    const html = intro ?? toHtml(result.intro, originalHtml, name);
    warnHiddenIntro(html, name);
    return patchActivityXmlField(result.xml, "intro", html);
  };

  const forumFields = (
    name: string,
    components: ComponentLike[],
    intro: string | null,
    originalHtml = ""
  ): string => {
    const html = intro ?? toHtml(components.filter((c) => !isActivity(c)), originalHtml, name);
    // An ordinary forum where students can open discussions
    const numbers = {
      duedate: 0,
      cutoffdate: 0,
      assessed: 0,
      assesstimestart: 0,
      assesstimefinish: 0,
      scale: 0,
      maxbytes: 0,
      maxattachments: 9,
      forcesubscribe: 0,
      trackingtype: 1,
      rsstype: 0,
      rssarticles: 0,
      timemodified: Math.floor(Date.now() / 1000),
      warnafter: 0,
      blockafter: 0,
      blockperiod: 0,
      completiondiscussions: 0,
      completionreplies: 0,
      completionposts: 0,
      displaywordcount: 0,
      lockdiscussionafter: 0,
      grade_forum: 0,
    };
    const lists = ["discussions", "subscriptions", "digests", "readposts", "trackedprefs", "poststags", "grades"];
    return [
      "<type>general</type>",
      `<name>${escapeXmlText(name)}</name>`,
      `<intro>${escapeXmlText(html)}</intro>`,
      "<introformat>1</introformat>",
      ...Object.entries(numbers).map(([tag, value]) => `<${tag}>${value}</${tag}>`),
      ...lists.map((tag) => `<${tag}>\n    </${tag}>`),
    ]
      .map((line) => `    ${line}`)
      .join("\n");
  };

  /** Parts of a board or word cloud that Moodle has no place for in a backup without students. */
  const warnActivityExtras = (components: ComponentLike[], name: string) => {
    for (const { type, props } of components as { type: string; props: BlockProps }[]) {
      if (type === "notes_board" && props.columns?.some((c) => c.items?.some((item) => item.trim()))) {
        warn(`"${name}": הפתקים שבלוח לא נכללים בקובץ. הלוח ייפתח ריק ב-Moodle.`);
      }
      if (type === "word_cloud" && props.centerWord?.trim()) {
        warn(`"${name}": ל"מילה מרכזית" אין הגדרה מתאימה ב-Moodle, ולכן היא לא נכללת בקובץ.`);
      }
    }
  };

  /** board.xml or wordcloud.xml fields, with the settings of a similar activity if there is one. */
  const boardOrCloudFields = (
    module: "board" | "wordcloud",
    args: {
      name: string;
      components: ComponentLike[];
      intro: string | null;
      originalHtml: string;
      instanceId: string;
      like: string | null;
    }
  ): string => {
    const { name, components, instanceId } = args;
    warnActivityExtras(components, name);
    const html =
      args.intro ?? toHtml(components.filter((c) => !isActivity(c)), args.originalHtml, name);
    const likeXml = args.like ? vfsText(input.vfs, `${args.like}/${module}.xml`) : null;
    const settings: Record<string, string> = {
      ...(module === "board" ? BOARD_SETTINGS : WORD_CLOUD_SETTINGS),
    };
    for (const tag of Object.keys(settings)) {
      settings[tag] = likeXml?.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1] ?? settings[tag]!;
    }
    const now = Math.floor(Date.now() / 1000);
    const head = {
      name: escapeXmlText(name),
      intro: escapeXmlText(html),
      introformat: 1,
      timemodified: now,
    };
    if (module === "wordcloud") {
      return xmlLines({
        ...head,
        timeopen: 0,
        timeclose: 0,
        ...settings,
        timecreated: now,
        lastwordchange: now,
      }).join("\n");
    }

    // A grade on a scale points at a scale of the original course
    if (!(Number(settings.grade) > 0)) settings.grade = "0.00000";
    const board = components.find((c) => c.type === "notes_board")!.props as BlockProps;
    const titles = board.columns?.length ? board.columns.map((c) => c.title) : ["", "", ""];
    const columns = titles.map(
      (title, i) =>
        `      <column id="${newRowId()}">\n        <boardid>${instanceId}</boardid>\n` +
        `        <name>${escapeXmlText(title?.trim() || UNTITLED_COLUMN)}</name>\n` +
        `        <sortorder>${i + 1}</sortorder>\n        <notes>\n        </notes>\n      </column>`
    );
    return [
      ...xmlLines({ ...head, historyid: 0, postby: 0, ...settings }),
      "    <columns>",
      ...columns,
      "    </columns>",
    ].join("\n");
  };

  /** The activity's own XML fields. `intro` overrides the HTML above the activity. */
  const activityFields = (
    module: ActivityModule,
    args: {
      name: string;
      cmid: string;
      components: ComponentLike[];
      intro: string | null;
      originalHtml: string;
      instanceId: string;
      like: string | null;
    }
  ): string => {
    const { name, cmid, components, intro, originalHtml } = args;
    if (module === "hvp") return hvpFields(name, cmid, components, intro, originalHtml);
    if (module === "forum") return forumFields(name, components, intro, originalHtml);
    return boardOrCloudFields(module, args);
  };

  /** Questions always have a grade; a board has one when the board it was modelled on does. */
  const addActivityGrade = (
    module: CreatableModule,
    args: { like: string | null; dir: string; instanceId: string; title: string }
  ) => {
    const { like, dir, instanceId, title } = args;
    const graded =
      module === "hvp" ||
      (module === "board" &&
        !!like &&
        Number(vfsText(vfs, `${dir}/board.xml`)?.match(/<grade>([^<]*)</)?.[1]) > 0);
    if (graded) addGradeItem(vfs, { fromDir: like, toDir: dir, id: instanceId, instanceId, title });
  };

  const pageFields = (name: string, components: ComponentLike[]): string =>
    `    <name>${escapeXmlText(name)}</name>
    <intro></intro>
    <introformat>1</introformat>
    <content>${escapeXmlText(toHtml(components, "", name))}</content>
${PAGE_FIELDS}
    <timemodified>${Math.floor(Date.now() / 1000)}</timemodified>`;

  /** Questions or another activity were added to a plain page: it becomes that activity in the same place. */
  const convertPage = (
    to: ActivityModule,
    binding: CourseMbzBinding,
    before: ComponentLike[],
    current: ComponentLike[],
    name: string
  ) => {
    const from = binding.modtype!;
    const cmid = binding.moodle_id;
    const field = from === "label" ? "intro" : "content";
    const xml = vfsText(vfs, `${binding.activity_dir}/${from}.xml`) ?? "";
    const html = fieldHtml(xml, field);
    const above = current.filter((c) => !isActivity(c));
    const intro = sameComponents(before, above) ? html : null;
    const instanceId = newRowId();
    const like = to === "forum" ? null : similarDir(to);
    const dir = convertActivity(vfs, {
      cmid,
      from,
      to,
      instanceId,
      contextId: activityContextId(xml) ?? instanceId,
      fields: activityFields(to, {
        name,
        cmid,
        components: current,
        intro,
        originalHtml: html,
        instanceId,
        like,
      }),
      like,
      fileArea: { from: field, to: "intro" },
    });
    addActivityGrade(to, { like, dir, instanceId, title: name });
    convertedActivities.set(cmid, { from, to });
    written.add(dir);
    changed(`${MODULE_TEXT[to].added}: "${name}" הפך ${MODULE_TEXT[to].became} באותו מקום`);
  };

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

    const writeHtml = (field: string, components: ComponentLike[]) => {
      written.add(binding.activity_dir!);
      return patchFile(path, (xml) =>
        patchActivityXmlField(xml, field, toHtml(components, fieldHtml(xml, field), name))
      );
    };

    if (modtype === "hvp") {
      const xml = vfsText(vfs, path);
      if (xml == null) return false;
      const originalIntro = before.slice(0, before.length - (readH5pContent(xml)?.parts.length ?? 0));
      const result = applyHvpEdits({ xml, originalIntro, current, others: allH5pContents });
      for (const text of result.warnings) warn(`"${name}": ${text}`);
      if (result.xml !== xml) vfs.set(path, encodeVfsText(result.xml));
      if (sameComponents(originalIntro, result.intro)) return result.xml !== xml;
      writeHtml("intro", result.intro);
      warnHiddenIntro(fieldHtml(vfsText(vfs, path) ?? "", "intro"), name);
      return true;
    }

    if (modtype === "board" || modtype === "wordcloud") {
      const type = modtype === "board" ? "notes_board" : "word_cloud";
      const isIt = (c: ComponentLike) => c.type === type;
      let written = false;
      if (!sameComponents(before.filter(isIt), current.filter(isIt))) {
        const now = current.find(isIt);
        if (!now) {
          warn(`"${name}": ה${componentLabel(type)} נמחק כאן, אבל יישאר ב-Moodle. כדי להסיר אותו יש למחוק את העמוד.`);
        } else {
          warnActivityExtras([now], name);
          if (modtype === "board") {
            const titles = ((now.props as BlockProps).columns ?? []).map((c) => c.title);
            const xml = vfsText(vfs, path) ?? "";
            const next = patchBoardColumns(xml, titles);
            if (next !== xml) {
              vfs.set(path, encodeVfsText(next));
              written = true;
            }
          }
        }
      }
      const rest = current.filter((c) => !isIt(c));
      if (sameComponents(before.filter((c) => !isIt(c)), rest)) return written;
      return writeHtml("intro", rest) || written;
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
    const current = componentsByPage.get(page.id) ?? [];
    const target = moduleFor(current);
    if ((binding.modtype === "page" || binding.modtype === "label") && target !== "page") {
      convertPage(target, binding, before.components, current, name);
    } else if (writeActivity(binding, before.components, current, name)) {
      changed(`עודכן תוכן: "${name}"`);
    }
  }

  // ── Home page (several Moodle items share one CB page) ────────────────────

  if (homePage) {
    const slices: (HomeSlice & { start: number })[] = [];
    for (const binding of sectionBindings) {
      const meta = binding.meta as unknown as SectionMeta;
      const before = summaryBySection.get(binding.moodle_id);
      if (!meta.mapsToHome) continue;
      slices.push({
        start: meta.summaryComponentStart ?? 0,
        name: "עמוד ראשי",
        // An empty summary can still take new components
        original: before?.components ?? [],
        current: [],
        hostsNew: true,
        write: (components) => {
          writtenSummaries.add(binding.moodle_id);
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

  // ── New pages and lessons ─────────────────────────────────────────────────

  const boundPages = new Set(activityBindings.map((b) => b.cb_id));
  const boundSections = new Set(sectionBindings.map((b) => b.cb_id));
  const cmidByPage = new Map(
    lessonActivities.filter((b) => !removedCmids.has(b.moodle_id)).map((b) => [b.cb_id, b.moodle_id])
  );
  const newPages: NewPage[] = [];
  const newLessons: { id: string; title: string; cbId: string }[] = [];

  for (const lesson of [...tree.sections].sort((a, b) => a.position - b.position)) {
    let sectionId = lessonBindings.find((b) => b.cb_id === lesson.id)?.moodle_id;
    if (!sectionId && !boundSections.has(lesson.id)) {
      sectionId = newSectionId();
      sequences.set(sectionId, []);
      newLessons.push({ id: sectionId, title: lesson.title, cbId: lesson.id });
      changed(`נוסף שיעור: "${lesson.title}"`);
    }
    const pages = tree.pages
      .filter((p) => p.section_id === lesson.id)
      .sort((a, b) => a.position - b.position);

    pages.forEach((page, at) => {
      if (boundPages.has(page.id)) return;
      const all = componentsByPage.get(page.id) ?? [];
      // A copied H5P page also carries notes about content that is not shown here
      const isNote = (c: ComponentLike) =>
        c.type === "text" && ((c.props as BlockProps).html ?? "").includes(H5P_NOTE);
      const components = all.filter((c) => !isNote(c));
      if (components.length < all.length) {
        warn(`"${page.title}": תוכן H5P שלא מוצג כאן לא הועתק לעמוד החדש.`);
      }
      // New pages start with an empty banner, so look at what would really be written
      const activity = components.find((c) => NOT_EXPORTED.has(c.type));
      const onlyActivity =
        activity &&
        !components.some(
          (c) => c !== activity && componentKey(c) !== componentKey({ type: c.type, props: {} })
        );
      if (!sectionId || onlyActivity) {
        warn(
          `עמוד חדש לא נכלל בקובץ: "${page.title}"` +
            (activity ? `. יש להוסיף את הפעילות (${componentLabel(activity.type as ComponentType)}) ישירות ב-Moodle.` : "")
        );
        return;
      }

      const cmid = newCmid();
      const module = moduleFor(components);
      newPages.push({ page, components, module, cmid });
      cmidByPage.set(page.id, cmid);

      // Next to its neighbour, inside the same subsection when the neighbour is in one
      const inLesson = sectionsInside(sectionId, sequences, manifest.sections);
      const holder = (id: string | undefined) =>
        id ? inLesson.find((s) => sequences.get(s)!.includes(id)) : undefined;
      const previous = pages.slice(0, at).reverse().map((p) => cmidByPage.get(p.id)).find(holder);
      const following = pages.slice(at + 1).map((p) => cmidByPage.get(p.id)).find(holder);
      const target = holder(previous) ?? holder(following) ?? sectionId;
      const sequence = [...sequences.get(target)!];
      const index = previous
        ? sequence.indexOf(previous) + 1
        : following
          ? sequence.indexOf(following)
          : sequence.length;
      sequence.splice(index, 0, cmid);
      sequences.set(target, sequence);

      const folder = target === sectionId ? "" : manifest.sections.find((s) => s.id === target)?.name;
      changed(
        `נוסף עמוד${module === "page" ? "" : ` ${MODULE_TEXT[module].withIt}`}: "${page.title}"` +
          (folder ? ` (בתוך "${folder}")` : "")
      );
    });
  }

  const originalLessons = lessonBindings.map((b) => b.moodle_id);
  const remaining = originalLessons.filter((id) => !removedSectionIds.has(id));
  const live = [...lessonBindings]
    .filter((b) => lessonById.has(b.cb_id))
    .sort((a, b) => lessonById.get(a.cb_id)!.position - lessonById.get(b.cb_id)!.position)
    .map((b) => b.moodle_id);
  const lessonsMoved = reordered(remaining.filter((id) => !kept.includes(id)), live);
  const finalLessons = lessonsMoved ? [...live, ...kept] : [...remaining];
  if (lessonsMoved) changed("שונה סדר השיעורים");

  const moodleIdByLesson = new Map([
    ...lessonBindings.map((b) => [b.cb_id, b.moodle_id] as const),
    ...newLessons.map((l) => [l.cbId, l.id] as const),
  ]);
  const lessonOrder = [...tree.sections]
    .sort((a, b) => a.position - b.position)
    .flatMap((l) => moodleIdByLesson.get(l.id) ?? []);
  for (const { id } of newLessons) {
    const previous = lessonOrder[lessonOrder.indexOf(id) - 1];
    finalLessons.splice(previous ? finalLessons.indexOf(previous) + 1 : 0, 0, id);
  }

  const sectionNumbers = new Map(manifest.sections.map((s) => [s.id, s.number]));
  if (lessonsMoved || newLessons.length > 0 || remaining.length < originalLessons.length) {
    const numbers = originalLessons.map((id) => sectionById.get(id)!.number).sort((a, b) => a - b);
    let last = Math.max(0, ...topLevel.map((s) => s.number));
    while (numbers.length < finalLessons.length) numbers.push(++last);
    finalLessons.forEach((id, i) => {
      const number = numbers[i]!;
      if (sectionNumbers.get(id) === number) return;
      sectionNumbers.set(id, number);
      if (!sectionById.has(id)) return;
      patchFile(sectionPath(id), (xml) => patchSectionNumber(xml, number));
      for (const cmid of sequences.get(id) ?? []) {
        const type = convertedActivities.get(cmid)?.to ?? typeByCmid.get(cmid);
        patchFile(`activities/${type}_${cmid}/module.xml`, (xml) =>
          patchModuleSectionNumber(xml, number)
        );
      }
    });
  }

  for (const { id, title } of newLessons) {
    createSection(vfs, { id, title, number: sectionNumbers.get(id)!, sequence: sequences.get(id)! });
  }
  const sectionOf = (cmid: string) => [...sequences].find(([, sequence]) => sequence.includes(cmid))![0];
  for (const { page, components, module, cmid } of newPages) {
    const sectionId = sectionOf(cmid);
    const rowId = newRowId();
    // The course's forum is usually the lecturer's announcements, which has other settings
    const like = module === "forum" ? null : similarDir(module, sectionId);
    const dir = createActivity(vfs, {
      cmid,
      module,
      sectionId,
      like,
      instanceId: rowId,
      contextId: rowId,
      sectionNumber: sectionNumbers.get(sectionId)!,
      fields:
        module === "page"
          ? pageFields(page.title, components)
          : activityFields(module, {
              name: page.title,
              cmid,
              components,
              intro: null,
              originalHtml: "",
              instanceId: rowId,
              like,
            }),
    });
    addActivityGrade(module, { like, dir, instanceId: rowId, title: page.title });
    written.add(dir);
  }

  for (const [id, sequence] of sequences) {
    if (!sectionById.has(id)) continue;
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
      convertedActivities,
      addedSections: newLessons,
      addedActivities: newPages.map(({ page, module, cmid }) => ({
        cmid,
        module,
        title: page.title,
        sectionId: sectionOf(cmid),
        inSubsection: !!sectionById.get(sectionOf(cmid))?.delegatedBy,
      })),
    })
  );

  const uses = [...written].flatMap((dir): FileUse[] => {
    const module = dir.match(/([a-z0-9]+)_\d+$/i)?.[1] ?? "";
    const xml = vfsText(vfs, `${dir}/${module}.xml`) ?? "";
    const contextId = activityContextId(xml);
    const filearea = module === "page" ? "content" : "intro";
    return contextId
      ? [{ dir, contextId, component: `mod_${module}`, filearea, itemid: "0", html: fieldHtml(xml, filearea) }]
      : [];
  });
  const courseContextId = vfsText(vfs, "moodle_backup.xml")?.match(
    /<original_course_contextid>(\d+)</
  )?.[1];
  for (const id of courseContextId ? writtenSummaries : []) {
    uses.push({
      dir: `sections/section_${id}`,
      contextId: courseContextId!,
      component: "course",
      filearea: "section",
      itemid: id,
      html: fieldHtml(vfsText(vfs, sectionPath(id)) ?? "", "summary"),
    });
  }
  const placeholders = Object.values(PLACEHOLDER_IMAGES).map(({ filename, sha1, base64 }) => ({
    filename,
    sha1,
    mimetype: "image/png",
    data: Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)),
  }));
  linkSharedFiles(
    vfs,
    uses,
    (component, filearea) =>
      pluginfileRefScore({ component, filearea } as Parameters<typeof pluginfileRefScore>[0]),
    placeholders
  );

  // ── What has no place in the original backup ──────────────────────────────

  for (const lesson of tree.sections) {
    if (lesson.opens_at || lesson.assignments_due_at) {
      warn(`"${lesson.title}": תאריכי הפתיחה וההגשה לא נכללים בקובץ.`);
    }
  }
  if (removedCmids.size > 0 && linksToRemoved(vfs, removedCmids, typeByCmid)) {
    warn("יש עמודים עם קישור לפעילות שנמחקה. הקישורים האלה לא יעבדו ב-Moodle.");
  }

  for (const [type, pages] of emptyOn) {
    const where = pages.size > 3 ? `${pages.size} עמודים` : [...pages].map((p) => `"${p}"`).join(", ");
    warn(
      type === "button"
        ? `כפתור בלי קישור: יופיע ב-Moodle, אבל לחיצה עליו לא תעשה דבר (${where}).`
        : `${componentLabel(type)} בלי כתובת: יופיע במקומו סימון זמני (${where}).`
    );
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

/** A section and the subsections inside it. */
function sectionsInside(
  sectionId: string,
  sequences: Map<string, string[]>,
  sections: { id: string; delegatedBy: string | null }[]
): string[] {
  const inner = (sequences.get(sectionId) ?? []).flatMap((cmid) => {
    const section = sections.find((s) => s.delegatedBy === cmid);
    return section ? sectionsInside(section.id, sequences, sections) : [];
  });
  return [sectionId, ...inner];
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
