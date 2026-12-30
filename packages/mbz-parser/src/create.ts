/**
 * Add new activities and sections to an extracted backup.
 * Each needs its own folder here plus an entry in moodle_backup.xml (see manifest.ts).
 */
import { vfsText } from "./extract";
import type { MbzVfs } from "./types";
import { encodeVfsText, escapeXmlText, patchXmlTagBody } from "./write";

/**
 * Ids of new items start here. Moodle replaces every id on restore; staying far above real ids
 * keeps links in the course to activities outside the backup from pointing at a new item.
 */
const FIRST_NEW_ID = 900_000_000;

/** Hands out ids that nothing in `used` has. */
export function idAllocator(used: Iterable<string>): () => string {
  let last = FIRST_NEW_ID - 1;
  for (const id of used) last = Math.max(last, Number(id) || 0);
  return () => String(++last);
}

const NULL = "$@NULL@$";
const HEADER = '<?xml version="1.0" encoding="UTF-8"?>\n';

const put = (vfs: MbzVfs, path: string, xml: string) => void vfs.set(path, encodeVfsText(xml));

const rawTag = (xml: string | null, tag: string): string | undefined =>
  xml?.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1];

/** The activity's context id, which ties it to its files. */
export function activityContextId(xml: string): string | null {
  return xml.match(/<activity\b[^>]*\scontextid="(\d+)"/)?.[1] ?? null;
}

export type CreatableModule = "page" | "hvp" | "forum" | "board" | "wordcloud";

/** Plugin versions of TAU's Moodle 4.5, for a backup with no activity of that type. */
const MODULE_VERSION: Record<CreatableModule, string> = {
  page: "2024100700",
  hvp: "2026031900",
  forum: "2024100700",
  board: "2025070716",
  wordcloud: "2024100700.01",
};

export interface NewActivity {
  cmid: string;
  instanceId: string;
  contextId: string;
  module: CreatableModule;
  sectionId: string;
  sectionNumber: number;
  /** XML of the activity's own fields, already escaped. */
  fields: string;
  /** Folder of an activity of the same type, to copy completion settings from. */
  like: string | null;
}

export function activityXml(a: Pick<NewActivity, "cmid" | "instanceId" | "contextId" | "module" | "fields">): string {
  return (
    `${HEADER}<activity id="${a.instanceId}" moduleid="${a.cmid}" modulename="${a.module}" contextid="${a.contextId}">\n` +
    `  <${a.module} id="${a.instanceId}">\n${a.fields}\n  </${a.module}>\n</activity>`
  );
}

function moduleVersion(vfs: MbzVfs, module: CreatableModule, like: string | null): string {
  const xml = like ? vfsText(vfs, `${like}/module.xml`) : null;
  return xml?.match(/<module\b[^>]*\sversion="([\d.]+)"/)?.[1] ?? MODULE_VERSION[module];
}

/** Forums also support rubric grading, which has a file of its own. */
function putGrading(vfs: MbzVfs, dir: string, module: CreatableModule): void {
  if (module === "forum") put(vfs, `${dir}/grading.xml`, `${HEADER}<areas>\n</areas>`);
}

export function createActivity(vfs: MbzVfs, a: NewActivity): string {
  const dir = `activities/${a.module}_${a.cmid}`;
  const like = a.like ? vfsText(vfs, `${a.like}/module.xml`) : null;
  const copied = (tag: string, fallback: string) => `  <${tag}>${rawTag(like, tag) ?? fallback}</${tag}>\n`;

  put(vfs, `${dir}/${a.module}.xml`, activityXml(a));
  putGrading(vfs, dir, a.module);
  put(
    vfs,
    `${dir}/module.xml`,
    `${HEADER}<module id="${a.cmid}" version="${moduleVersion(vfs, a.module, a.like)}">\n` +
      `  <modulename>${a.module}</modulename>\n` +
      `  <sectionid>${a.sectionId}</sectionid>\n` +
      `  <sectionnumber>${a.sectionNumber}</sectionnumber>\n` +
      `  <idnumber></idnumber>\n` +
      `  <added>${Math.floor(Date.now() / 1000)}</added>\n` +
      `  <score>0</score>\n  <indent>0</indent>\n` +
      `  <visible>1</visible>\n  <visibleoncoursepage>1</visibleoncoursepage>\n  <visibleold>1</visibleold>\n` +
      `  <groupmode>0</groupmode>\n  <groupingid>0</groupingid>\n` +
      copied("completion", "1") +
      copied("completiongradeitemnumber", NULL) +
      copied("completionpassgrade", "0") +
      copied("completionview", "0") +
      `  <completionexpected>0</completionexpected>\n` +
      `  <availability>${NULL}</availability>\n` +
      `  <showdescription>0</showdescription>\n  <downloadcontent>1</downloadcontent>\n  <lang></lang>\n` +
      `  <tags>\n  </tags>\n</module>`
  );
  put(vfs, `${dir}/inforef.xml`, `${HEADER}<inforef>\n</inforef>`);
  put(
    vfs,
    `${dir}/grades.xml`,
    `${HEADER}<activity_gradebook>\n  <grade_items>\n  </grade_items>\n  <grade_letters>\n  </grade_letters>\n</activity_gradebook>`
  );
  put(
    vfs,
    `${dir}/roles.xml`,
    `${HEADER}<roles>\n  <role_overrides>\n  </role_overrides>\n  <role_assignments>\n  </role_assignments>\n</roles>`
  );
  put(
    vfs,
    `${dir}/filters.xml`,
    `${HEADER}<filters>\n  <filter_actives>\n  </filter_actives>\n  <filter_configs>\n  </filter_configs>\n</filters>`
  );
  put(vfs, `${dir}/calendar.xml`, `${HEADER}<events>\n</events>`);
  put(
    vfs,
    `${dir}/competencies.xml`,
    `${HEADER}<course_module_competencies>\n  <competencies>\n  </competencies>\n</course_module_competencies>`
  );
  put(
    vfs,
    `${dir}/grade_history.xml`,
    `${HEADER}<grade_history>\n  <grade_grades>\n  </grade_grades>\n</grade_history>`
  );
  return dir;
}

export function createSection(
  vfs: MbzVfs,
  s: { id: string; number: number; title: string; sequence: string[] }
): void {
  put(
    vfs,
    `sections/section_${s.id}/section.xml`,
    `${HEADER}<section id="${s.id}">\n  <number>${s.number}</number>\n  <name>${escapeXmlText(s.title)}</name>\n` +
      `  <summary></summary>\n  <summaryformat>1</summaryformat>\n  <sequence>${s.sequence.join(",")}</sequence>\n` +
      `  <visible>1</visible>\n  <availabilityjson>${NULL}</availabilityjson>\n` +
      `  <component>${NULL}</component>\n  <itemid>${NULL}</itemid>\n` +
      `  <timemodified>${Math.floor(Date.now() / 1000)}</timemodified>\n</section>`
  );
  put(vfs, `sections/section_${s.id}/inforef.xml`, `${HEADER}<inforef>\n</inforef>`);
}

/**
 * Turn an activity into another type in the same place. It keeps its cmid, so its position,
 * visibility, access rules and other activities' conditions on it stay valid.
 */
export function convertActivity(
  vfs: MbzVfs,
  args: {
    cmid: string;
    from: string;
    to: CreatableModule;
    instanceId: string;
    contextId: string;
    fields: string;
    like: string | null;
    /** Where its files were and where the new type keeps them. */
    fileArea: { from: string; to: string };
  }
): string {
  const { cmid, from, to } = args;
  const oldDir = `activities/${from}_${cmid}/`;
  const dir = `activities/${to}_${cmid}`;
  for (const [path, data] of [...vfs]) {
    if (!path.startsWith(oldDir)) continue;
    vfs.delete(path);
    if (path !== `${oldDir}${from}.xml`) vfs.set(`${dir}/${path.slice(oldDir.length)}`, data);
  }
  put(vfs, `${dir}/${to}.xml`, activityXml({ ...args, module: to }));
  putGrading(vfs, dir, to);

  const module = vfsText(vfs, `${dir}/module.xml`) ?? "";
  put(
    vfs,
    `${dir}/module.xml`,
    (patchXmlTagBody(module, "modulename", to) ?? module).replace(
      /(<module\b[^>]*\sversion=")[\d.]+"/,
      (_m, start: string) => `${start}${moduleVersion(vfs, to, args.like)}"`
    )
  );

  const files = vfsText(vfs, "files.xml");
  if (files) {
    put(
      vfs,
      "files.xml",
      files.replace(FILE_RE, (block) =>
        rawTag(block, "contextid") === args.contextId &&
        rawTag(block, "component") === `mod_${from}` &&
        rawTag(block, "filearea") === args.fileArea.from
          ? block
              .replace(/<component>[^<]*/, `<component>mod_${to}`)
              .replace(/<filearea>[^<]*/, `<filearea>${args.fileArea.to}`)
          : block
      )
    );
  }

  // Links name the activity type: $@PAGEVIEWBYID*12@$
  const oldLink = `$@${from.toUpperCase()}VIEWBYID*${cmid}@$`;
  const newLink = `$@${to.toUpperCase()}VIEWBYID*${cmid}@$`;
  for (const path of [...vfs.keys()]) {
    if (!/^(activities|sections|course)\/.*\.xml$/.test(path)) continue;
    const xml = vfsText(vfs, path)!;
    if (xml.includes(oldLink)) put(vfs, path, xml.split(oldLink).join(newLink));
  }
  return dir;
}

/** Add ids to an inforef.xml, which tells Moodle what else to restore for the activity. */
function addReferences(vfs: MbzVfs, dir: string, group: string, item: string, ids: string[]): void {
  const xml = vfsText(vfs, `${dir}/inforef.xml`) ?? `${HEADER}<inforef>\n</inforef>`;
  const items = ids.map((id) => `    <${item}>\n      <id>${id}</id>\n    </${item}>\n`).join("");
  const close = new RegExp(`[ \\t]*</${group}>`);
  put(
    vfs,
    `${dir}/inforef.xml`,
    close.test(xml)
      ? xml.replace(close, (end) => items + end)
      : xml.replace("</inforef>", () => `  <${group}>\n${items}  </${group}>\n</inforef>`)
  );
}

/** An H5P activity's grade item as Moodle creates it: out of 100, in the course's own category. */
const defaultGradeItem = (id: string): string => {
  const fields: Record<string, string | number> = {
    categoryid: NULL,
    itemname: "",
    itemtype: "mod",
    itemmodule: "hvp",
    iteminstance: "",
    itemnumber: 0,
    iteminfo: NULL,
    idnumber: "",
    calculation: NULL,
    gradetype: 1,
    grademax: "100.00000",
    grademin: "0.00000",
    scaleid: NULL,
    outcomeid: NULL,
    gradepass: "0.00000",
    multfactor: "1.00000",
    plusfactor: "0.00000",
    aggregationcoef: "0.00000",
    aggregationcoef2: "0.00000",
    weightoverride: 0,
    // After the items the target course already has
    sortorder: 1000 + (Number(id) % 1000),
    display: 0,
    decimals: NULL,
    hidden: 0,
    locked: 0,
    locktime: 0,
    needsupdate: 0,
    timecreated: NULL,
    timemodified: NULL,
  };
  const lines = Object.entries(fields).map(([tag, value]) => `      <${tag}>${value}</${tag}>\n`);
  return `<grade_item id="${id}">\n${lines.join("")}      <grade_grades>\n      </grade_grades>\n    </grade_item>`;
};

/** Give an activity a grade item, with the settings of a similar activity's one if there is one. */
export function addGradeItem(
  vfs: MbzVfs,
  args: { fromDir: string | null; toDir: string; id: string; instanceId: string; title: string }
): void {
  const item = args.fromDir
    ? vfsText(vfs, `${args.fromDir}/grades.xml`)?.match(/<grade_item\b[\s\S]*?<\/grade_item>/)?.[0]
    : defaultGradeItem(args.id);
  const target = vfsText(vfs, `${args.toDir}/grades.xml`);
  if (!item || !target) return;
  let copy = item
    .replace(/<grade_item\b[^>]*>/, `<grade_item id="${args.id}">`)
    // Grades of real students, when the backup has them
    .replace(/<grade_grades>[\s\S]*<\/grade_grades>/, "<grade_grades>\n      </grade_grades>");
  copy = patchXmlTagBody(copy, "itemname", args.title) ?? copy;
  copy = patchXmlTagBody(copy, "iteminstance", args.instanceId) ?? copy;
  copy = patchXmlTagBody(copy, "idnumber", "") ?? copy;
  put(
    vfs,
    `${args.toDir}/grades.xml`,
    target.replace(/<grade_items>[\s\S]*?<\/grade_items>/, () => `<grade_items>\n    ${copy}\n  </grade_items>`)
  );
  addReferences(vfs, args.toDir, "grade_itemref", "grade_item", [args.id]);
}

const FILE_RE = /<file\b[^>]*>[\s\S]*?<\/file>/g;

export interface FileUse {
  /** Activity or section folder. */
  dir: string;
  contextId: string;
  component: string;
  filearea: string;
  /** Section id for section summaries, "0" for activities. */
  itemid: string;
  html: string;
}

/** A file the backup does not have yet. */
export interface NewFile {
  filename: string;
  sha1: string;
  mimetype: string;
  data: Uint8Array;
}

const newFileBlock = (file: NewFile) => {
  const now = Math.floor(Date.now() / 1000);
  const fields: Record<string, string | number> = {
    contenthash: file.sha1,
    contextid: "",
    component: "",
    filearea: "",
    itemid: "",
    filepath: "/",
    filename: escapeXmlText(file.filename),
    userid: NULL,
    filesize: file.data.length,
    mimetype: file.mimetype,
    status: 0,
    timecreated: now,
    timemodified: now,
    source: escapeXmlText(file.filename),
    author: NULL,
    license: NULL,
    sortorder: 0,
    repositorytype: NULL,
    repositoryid: NULL,
    reference: NULL,
  };
  const lines = Object.entries(fields).map(([tag, value]) => `    <${tag}>${value}</${tag}>\n`);
  return `<file id="0">\n${lines.join("")}  </file>`;
};

/**
 * Give activities the files their HTML uses (`@@PLUGINFILE@@/name`) but only another item has.
 * The file itself is shared: a backup stores it once per content.
 */
export function linkSharedFiles(
  vfs: MbzVfs,
  uses: FileUse[],
  /** Preference between same-named files; negative = never. */
  score: (component: string, filearea: string) => number,
  /** Files to add to the backup when the HTML uses them. */
  newFiles: NewFile[] = []
): void {
  const xml = vfsText(vfs, "files.xml");
  if (!xml || !uses.some((u) => u.html.includes("@@PLUGINFILE@@"))) return;

  const files = (xml.match(FILE_RE) ?? []).map((block) => {
    const tag = (name: string) => decodeXml(rawTag(block, name) ?? "");
    const folder = tag("filepath") || "/";
    return {
      block,
      id: block.match(/<file\b[^>]*\sid="(\d+)"/)?.[1] ?? "",
      contextId: tag("contextid"),
      filearea: tag("filearea"),
      itemid: tag("itemid"),
      name: tag("filename"),
      path: folder.slice(1) + tag("filename"),
      score: score(tag("component"), tag("filearea")),
    };
  });
  const nextId = idAllocator(files.map((f) => f.id));
  const added: string[] = [];

  for (const use of uses) {
    const paths = new Set(
      [...use.html.matchAll(/@@PLUGINFILE@@\/([^"'?#<>\s]+)/g)].map(([, raw]) => decodeName(raw!))
    );
    const ids: string[] = [];
    for (const path of paths) {
      const has = files.some(
        (f) =>
          f.contextId === use.contextId &&
          f.filearea === use.filearea &&
          f.itemid === use.itemid &&
          f.path === path
      );
      if (has) continue;
      const fresh = newFiles.find((f) => f.filename === path);
      const source = files
        .filter((f) => f.score >= 0 && (f.path === path || f.name === path))
        .reduce<(typeof files)[number] | null>((best, f) => (best && best.score >= f.score ? best : f), null);
      if (fresh) vfs.set(`files/${fresh.sha1.slice(0, 2)}/${fresh.sha1}`, fresh.data);
      const block = fresh ? newFileBlock(fresh) : source?.block;
      if (!block) continue;
      const id = nextId();
      const values: Record<string, string> = {
        contextid: use.contextId,
        component: use.component,
        filearea: use.filearea,
        itemid: use.itemid,
        filepath: `/${path.slice(0, path.lastIndexOf("/") + 1)}`,
      };
      let copy = block.replace(/<file\b[^>]*>/, `<file id="${id}">`);
      for (const [tag, value] of Object.entries(values)) copy = patchXmlTagBody(copy, tag, value) ?? copy;
      added.push(copy);
      ids.push(id);
    }
    if (ids.length > 0) addReferences(vfs, use.dir, "fileref", "file", ids);
  }
  if (added.length > 0) {
    put(vfs, "files.xml", xml.replace(/\s*<\/files>\s*$/, (end) => `\n  ${added.join("\n  ")}${end}`));
  }
}

function decodeXml(text: string): string {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&(?:apos|#0?39);/g, "'")
    .replace(/&amp;/g, "&");
}

function decodeName(raw: string): string {
  const plain = raw.replace(/&amp;/g, "&");
  try {
    return decodeURIComponent(plain);
  } catch {
    return plain;
  }
}
