/** End to end on a made-up course: .mbz → import → edit → export → read the .mbz again. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildManifest,
  encodeVfsText,
  extract,
  sha1Hex,
  unescapeXmlEntities,
  vfsText,
  vfsToMbz,
  type MbzVfs,
} from "@workspace/mbz-parser";

const db = vi.hoisted(() => ({ rows: {} as Record<string, Record<string, unknown>[]> }));

/** Like Postgres jsonb: undefined is dropped and object keys are reordered. */
function jsonb(value: unknown): unknown {
  const sortKeys = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sortKeys)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.entries(v)
              .sort(([a], [b]) => a.length - b.length || (a < b ? -1 : 1))
              .map(([k, x]) => [k, sortKeys(x)])
          )
        : v;
  return sortKeys(JSON.parse(JSON.stringify(value)));
}

vi.mock("./supabase", () => ({
  supabase: {
    from: (table: string) => ({
      insert: (input: Record<string, unknown> | Record<string, unknown>[]) => {
        const rows = [input].flat().map((r) => ({
          id: crypto.randomUUID(),
          ...(jsonb(r) as Record<string, unknown>),
        }));
        (db.rows[table] ??= []).push(...rows);
        return Object.assign(Promise.resolve({ error: null }), {
          select: () => ({ single: async () => ({ data: rows[0], error: null }) }),
        });
      },
    }),
  },
}));

import { importCourseFromMbz } from "./mbzImport";
import { mapMbzToCourse } from "./mbzMap";
import { PLACEHOLDER_IMAGES } from "./mbzPlaceholderImages";
import { newCourseBase } from "./mbzExport";
import { buildMbzExport } from "./mbzExportBuild";
import type { CourseMbzBinding } from "./mbzTypes";
import type { CourseTree, PageComponent } from "./types";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

interface FakeActivity {
  id: number;
  type: string;
  name: string;
  /** Raw XML of the activity's own fields. */
  body: string;
}
interface FakeSection {
  id: number;
  number: number;
  name: string;
  summary?: string;
  /** Subsection instance id when this section belongs to a subsection activity. */
  subsection?: number;
  activities: FakeActivity[];
}

const PAGE_10 =
  `<div style="max-width: 800px;"><p><img class="img-fluid" src="@@PLUGINFILE@@/hero%20one.png" alt="Banner" width="900" height="197"></p>` +
  `<p>Hello page</p>` +
  `<div style="text-align: center;"><a href="$@RESOURCEVIEWBYID*30@$" target="_blank"><img style="cursor: pointer;" src="@@PLUGINFILE@@/Frame%201.png" alt="Transcript" width="159" height="60"></a></div></div>`;

const page = (id: number, html: string): FakeActivity => ({
  id,
  type: "page",
  name: `P${id}`,
  body: `<intro></intro><content>${esc(html)}</content>`,
});
const label = (id: number, html: string): FakeActivity => ({
  id,
  type: "label",
  name: `L${id}`,
  body: `<intro>${esc(html)}</intro>`,
});

const mc = (question: string, answers: [string, boolean][], extra: object = {}) => ({
  library: "H5P.MultiChoice 1.16",
  subContentId: "1b4e28ba-2fa1-4d3b-a3f5-ef19b5a7633b",
  metadata: { title: "Old" },
  params: {
    question,
    media: { type: { library: "H5P.Image 1.1", params: { file: { path: "images/x.png" } } } },
    answers: answers.map(([text, correct]) => ({
      text: `<div>${text}</div>`,
      correct,
      tipsAndFeedback: { tip: "", chosenFeedback: `<div>About ${text}</div>`, notChosenFeedback: "" },
    })),
    behaviour: { type: "auto", singlePoint: false, enableRetry: false },
    UI: { checkAnswerButton: "Check it" },
    ...extra,
  },
});
const hvp = (id: number, library: string, json: object, intro = ""): FakeActivity => ({
  id,
  type: "hvp",
  name: `H${id}`,
  body:
    `<machine_name>${library.split(" ")[0]}</machine_name><major_version>1</major_version>` +
    `<minor_version>${library.split(".").pop()}</minor_version>` +
    `<intro>${esc(intro)}</intro><json_content>${esc(JSON.stringify(json))}</json_content>`,
});
const drag = { library: "H5P.DragQuestion 1.14", params: { question: { task: { elements: [] } } } };
const FIRST_50 = mc("<p><strong>First?</strong></p>", [["Red", true], ["Blue", false]]);
const H5P_50 = {
  content: [
    { content: FIRST_50 },
    { content: drag },
    { content: mc("<p>Second one here?</p>", [["Yes", true], ["No", false], ["Maybe", false]]) },
    {
      content: {
        library: "H5P.TrueFalse 1.8",
        params: { question: "<p>Is it so?</p>", correct: "true", l10n: { trueText: "T" } },
      },
    },
  ].map((entry) => ({ ...entry, useSeparator: "auto" })),
};

const COURSE: FakeSection[] = [
  {
    id: 100,
    number: 0,
    name: "General",
    summary: "<p>Welcome summary</p>",
    activities: [label(5, "<p>Home label</p>"), label(6, "<p>Second label</p>")],
  },
  {
    id: 101,
    number: 1,
    name: "Lesson 1",
    activities: [
      page(10, PAGE_10),
      { id: 11, type: "forum", name: "F11", body: `<intro></intro>` },
      label(12, "<p>Label text</p>"),
      page(13, "<p>Thirteen</p>"),
      { id: 20, type: "subsection", name: "Folder", body: "" },
    ],
  },
  {
    id: 102,
    number: 2,
    name: "Lesson 2",
    activities: [
      { id: 30, type: "resource", name: "R30", body: `<intro></intro>` },
      {
        id: 31,
        type: "url",
        name: "U31",
        body: `<intro></intro><externalurl>https://old.example/a?x=1&amp;y=2</externalurl>`,
      },
    ],
  },
  { id: 103, number: 3, name: "Lesson 3", activities: [
    page(40, "<p>Forty</p>"),
    hvp(50, "H5P.Column 1.22", H5P_50, "<p>Answer all</p>"),
    hvp(51, "H5P.MultiChoice 1.16", mc("<h3>Alone<br>here?</h3>\n", [["A", true], ["B", false]]).params),
  ] },
  // Never named in Moodle, which shows it as "נושא 4"
  { id: 104, number: 4, name: "$@NULL@$", activities: [] },
  {
    id: 109,
    number: 5,
    name: "Folder",
    subsection: 1020,
    activities: [page(21, "<p>Nested</p>")],
  },
];

function buildArchive(): MbzVfs {
  const vfs: MbzVfs = new Map();
  const put = (path: string, text: string) => vfs.set(path, encodeVfsText(text));
  const all = COURSE.flatMap((s) => s.activities.map((a) => ({ ...a, section: s })));
  const setting = (level: string, name: string) =>
    `<setting><level>${level}</level><${level}>${name}</${level}><name>${name}_included</name><value>1</value></setting>`;

  const activities = all.map(
    (a) =>
      `<activity><moduleid>${a.id}</moduleid><sectionid>${a.section.id}</sectionid><modulename>${a.type}</modulename><title>${a.name}</title><directory>activities/${a.type}_${a.id}</directory></activity>`
  );
  const sections = COURSE.map(
    (s) =>
      `<section><sectionid>${s.id}</sectionid><title>${s.name}</title><directory>sections/section_${s.id}</directory></section>`
  );
  const settings = [
    ...COURSE.map((s) => setting("section", `section_${s.id}`)),
    ...all.map((a) => setting("activity", `${a.type}_${a.id}`)),
  ];
  put(
    "moodle_backup.xml",
    `<moodle_backup><information><original_wwwroot>https://m.example</original_wwwroot>` +
      `<original_course_fullname>Demo</original_course_fullname>` +
      `<details><detail><type>course</type></detail></details>` +
      `<contents><activities>${activities.join("")}</activities><sections>${sections.join("")}</sections></contents>` +
      `<settings>${settings.join("")}</settings></information></moodle_backup>`
  );
  const files = ["hero one.png", "Frame 1.png", "a+b.png"].map(
    (name, i) =>
      `<file><contenthash>a${i}bb</contenthash><contextid>77</contextid><component>mod_page</component><filearea>content</filearea><itemid>0</itemid><filepath>/</filepath><filename>${name}</filename><mimetype>image/png</mimetype></file>`
  );
  put("files.xml", `<files>${files.join("")}</files>`);

  for (const s of COURSE) {
    put(
      `sections/section_${s.id}/section.xml`,
      `<section id="${s.id}"><number>${s.number}</number><name>${s.name}</name>` +
        `<summary>${esc(s.summary ?? "")}</summary>` +
        `<sequence>${s.activities.map((a) => a.id).join(",")}</sequence>` +
        `<component>${s.subsection ? "mod_subsection" : "$@NULL@$"}</component>` +
        `<itemid>${s.subsection ?? "$@NULL@$"}</itemid></section>`
    );
  }
  for (const a of all) {
    const dir = `activities/${a.type}_${a.id}`;
    put(
      `${dir}/${a.type}.xml`,
      `<activity id="${1000 + a.id}" moduleid="${a.id}" modulename="${a.type}"><${a.type} id="${1000 + a.id}"><name>${a.name}</name>${a.body}</${a.type}></activity>`
    );
    put(
      `${dir}/module.xml`,
      `<module id="${a.id}"><modulename>${a.type}</modulename><sectionid>${a.section.id}</sectionid><sectionnumber>${a.section.number}</sectionnumber></module>`
    );
  }
  return vfs;
}

interface Course {
  tree: CourseTree;
  components: PageComponent[];
  page: (title: string) => CourseTree["pages"][number];
  on: (title: string) => PageComponent[];
}

async function roundtrip(edit: (course: Course) => void = () => {}) {
  const original = buildArchive();
  const bytes = new Uint8Array(vfsToMbz(original, { format: "tgz" }));
  await importCourseFromMbz(new File([bytes], "demo.mbz"));

  const rows = db.rows as unknown as {
    courses: CourseTree["course"][];
    sections: CourseTree["sections"];
    pages: CourseTree["pages"];
    components: PageComponent[];
    course_mbz_bindings: CourseMbzBinding[];
  };
  const course: Course = {
    tree: { course: rows.courses[0]!, sections: rows.sections, pages: rows.pages },
    components: rows.components,
    page: (title) => course.tree.pages.find((p) => p.title === title)!,
    on: (title) => course.components.filter((c) => c.page_id === course.page(title).id),
  };
  edit(course);

  const result = buildMbzExport({
    vfs: original,
    bindings: rows.course_mbz_bindings,
    tree: course.tree,
    componentsByPage: new Map(
      course.tree.pages.map((p) => [
        p.id,
        course.components.filter((c) => c.page_id === p.id).sort((a, b) => a.position - b.position),
      ])
    ),
  });
  const { vfs: out } = await extract(new Uint8Array(vfsToMbz(result.vfs)).buffer);
  const differing = [...original.keys()].filter((k) => vfsText(original, k) !== vfsText(out, k));
  const field = (path: string, tag: string) =>
    unescapeXmlEntities(
      vfsText(out, path)!.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))![1]!
    );
  const manifest = vfsText(out, "moodle_backup.xml")!;
  /** Activities Moodle would restore into a section, in order. */
  const restored = (section: number) =>
    [...manifest.matchAll(/<moduleid>(\d+)<\/moduleid>\s*<sectionid>(\d+)</g)]
      .filter((m) => m[2] === String(section))
      .map((m) => Number(m[1]));
  /** The H5P content Moodle would restore. */
  const h5p = (id: number) => JSON.parse(field(`activities/hvp_${id}/hvp.xml`, "json_content"));
  return { ...result, out, differing, field, manifest, restored, h5p };
}

type AnyQuestion = {
  questionType: string;
  prompt: string;
  options: { id: string; text: string }[];
  correctOptionId?: string;
  explanation?: string;
};
const questionsOn = (c: Course, title: string) =>
  c
    .on(title)
    .filter((x) => x.type === "question")
    .sort((a, b) => a.position - b.position);
const q = (component: PageComponent) => component.props as unknown as AnyQuestion;
const prompts = (json: { content: { content: { params: { question: unknown } } }[] }) =>
  json.content.map((e) => (typeof e.content.params.question === "string" ? e.content.params.question : "drag"));

beforeEach(() => {
  db.rows = {};
});

describe("buildMbzExport", () => {
  it("changes nothing when nothing was edited", async () => {
    const r = await roundtrip((c) => expect(c.tree.course.title).toBe("Demo"));
    expect(r.differing).toEqual([]);
    expect(r.changes).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  it("rewrites only the edited page and keeps links, image size and image buttons", async () => {
    const r = await roundtrip((c) => {
      c.on("P10").find((x) => x.type === "text")!.props = { html: "<p>Costs $100 & $1</p>" };
    });
    expect(r.differing).toEqual(["activities/page_10/page.xml"]);
    const html = r.field("activities/page_10/page.xml", "content");
    expect(html).toContain("<p>Costs $100 & $1</p>");
    expect(html).not.toContain("Hello page");
    expect(html).toContain('src="@@PLUGINFILE@@/hero%20one.png" alt="Banner" width="900"');
    expect(html).toContain('<a href="$@RESOURCEVIEWBYID*30@$" target="_blank" rel="noopener"><img');
    expect(html).toContain('alt="Transcript" width="159" height="60"');
    expect(r.warnings).toEqual([]);
  });

  it("writes a changed link without touching descriptions", async () => {
    const r = await roundtrip((c) => {
      c.on("U31")[0]!.props.url = "https://new.example/?a=1&b=2";
    });
    expect(r.differing).toEqual(["activities/url_31/url.xml"]);
    expect(r.field("activities/url_31/url.xml", "externalurl")).toBe(
      "https://new.example/?a=1&b=2"
    );
    expect(r.field("activities/url_31/url.xml", "intro")).toBe("");
  });

  it("exports page order and renames where Moodle reads them", async () => {
    const r = await roundtrip((c) => {
      const [a, b] = [c.page("P10"), c.page("P13")];
      [a.position, b.position] = [b.position, a.position];
      b.title = "New <name>";
    });
    expect(r.restored(101)).toEqual([13, 11, 12, 10, 20]);
    expect(r.field("sections/section_101/section.xml", "sequence")).toBe("13,11,12,10,20");
    expect(r.field("activities/page_13/page.xml", "name")).toBe("New <name>");
    expect(r.manifest).toContain("<title>New &lt;name&gt;</title>");
    expect(r.warnings).toEqual([]);
  });

  it("shows Moodle's default name for unnamed lessons and exports a new one", async () => {
    const r = await roundtrip((c) => {
      expect(c.tree.sections.map((s) => s.title)).toEqual([
        "Lesson 1",
        "Lesson 2",
        "Lesson 3",
        "נושא 4",
      ]);
      c.tree.sections[3]!.title = "Summary";
    });
    expect(r.field("sections/section_104/section.xml", "name")).toBe("Summary");
    expect(r.changes).toEqual(['שונה שם שיעור: "נושא 4" ← "Summary"']);
  });

  it("deletes a page together with its Moodle settings", async () => {
    const r = await roundtrip((c) => {
      c.tree.pages = c.tree.pages.filter((p) => p.title !== "R30");
    });
    expect(r.restored(102)).toEqual([31]);
    expect(r.manifest).not.toContain("resource_30");
    expect(r.warnings.join()).toContain("קישור לפעילות שנמחקה");
  });

  it("reorders lessons by number and removes a fully deleted lesson", async () => {
    const r = await roundtrip((c) => {
      const lesson = (t: string) => c.tree.sections.find((s) => s.title === t)!;
      const gone = lesson("Lesson 2").id;
      lesson("Lesson 3").position = 0;
      lesson("Lesson 1").position = 1;
      c.tree.sections = c.tree.sections.filter((s) => s.id !== gone);
      c.tree.pages = c.tree.pages.filter((p) => p.section_id !== gone);
    });
    expect(r.field("sections/section_103/section.xml", "number")).toBe("1");
    expect(r.field("sections/section_101/section.xml", "number")).toBe("2");
    expect(r.field("activities/page_40/module.xml", "sectionnumber")).toBe("1");
    expect(r.manifest).not.toContain("section_102");
    expect(r.restored(102)).toEqual([]);
  });

  it("keeps a deleted lesson that still holds a forum, and drops its emptied subsection", async () => {
    const r = await roundtrip((c) => {
      const gone = c.tree.sections.find((s) => s.title === "Lesson 1")!.id;
      c.tree.sections = c.tree.sections.filter((s) => s.id !== gone);
      c.tree.pages = c.tree.pages.filter((p) => p.section_id !== gone);
    });
    expect(r.restored(101)).toEqual([11]);
    expect(r.manifest).not.toMatch(/subsection_20|section_109/);
    expect(r.warnings.join()).toContain('השיעור "Lesson 1" נמחק, אבל יישאר');
  });

  it("warns when pages cross a subsection border", async () => {
    const r = await roundtrip((c) => {
      const [a, b] = [c.page("P13"), c.page("P21")];
      [a.position, b.position] = [b.position, a.position];
    });
    expect(r.warnings.join()).toContain("תת-נושא");
  });

  it("keeps home page edits in the Moodle item they belong to", async () => {
    const r = await roundtrip((c) => {
      const home = c.on("עמוד ראשי").sort((a, b) => a.position - b.position);
      expect(home.map((x) => x.props.html)).toEqual([
        "<p>Welcome summary</p>",
        "<p>Home label</p>",
        "<p>Second label</p>",
      ]);
      home[2]!.props = { html: "<p>Second label, edited</p>" };
      // A new component at the very top must not shift the others
      home.forEach((x) => (x.position += 1));
      c.components.push({ ...home[0]!, id: "new", position: 0, props: { html: "<p>First</p>" } });
      c.components.splice(c.components.indexOf(home[1]!), 1);
    });
    expect(r.field("sections/section_100/section.xml", "summary")).toBe(
      "<p>First</p>\n<p>Welcome summary</p>"
    );
    expect(r.field("activities/label_6/label.xml", "intro")).toBe("<p>Second label, edited</p>");
    expect(r.restored(100)).toEqual([6]);
  });

  it("names everything that cannot be exported", async () => {
    const r = await roundtrip((c) => {
      const base = c.on("P13")[0]!;
      c.components.push({ ...base, id: "q", type: "interactive_video", position: 9, props: {} });
      const lesson = c.tree.sections[0]!;
      c.tree.pages.push({ ...c.page("P13"), id: "p-new", title: "Extra page", position: 9 });
      c.components.push({ ...base, id: "f", page_id: "p-new", type: "interactive_video", props: {} });
      lesson.opens_at = "2027-01-01";
    });
    const text = r.warnings.join("\n");
    for (const part of ["אינטרקטיבי", "Extra page", "תאריכי"]) {
      expect(text).toContain(part);
    }
    expect(r.field("activities/page_13/page.xml", "content")).toBe("<p>Thirteen</p>");
  });
});

describe("buildMbzExport: new pages and lessons", () => {
  const NEW = 900000000;
  let count = 0;
  const addPage = (c: Course, title: string, sectionId: string, position: number, parts: [string, object][]) => {
    const id = `new-${title}-${++count}`;
    c.tree.pages.push({ ...c.page("P13"), id, title, section_id: sectionId, position });
    parts.forEach(([type, props], i) =>
      c.components.push({ ...c.on("P13")[0]!, id: `${id}-${i}`, page_id: id, type, position: i, props } as PageComponent)
    );
  };
  const ASK: [string, object] = [
    "question",
    {
      questionType: "single_choice",
      prompt: "New & <ask>?",
      options: [{ id: "a", text: "One" }, { id: "b", text: "Two" }],
      correctOptionId: "b",
    },
  ];
  const TF: [string, object] = ["question", { questionType: "yes_no", prompt: "So?", correctOptionId: "__incorrect" }];

  it("creates a Moodle page next to its neighbour, with the images it shares", async () => {
    const r = await roundtrip((c) => {
      const p10 = c.page("P10");
      const image = c.on("P10").find((x) => "imageUrl" in x.props)!.props as { imageUrl: string };
      expect(image.imageUrl).toContain("https://m.example/pluginfile.php/77/");
      addPage(c, "Fresh & new", p10.section_id!, p10.position + 0.5, [
        ["text", { html: "<p>Hi</p>" }],
        ["image", { imageUrl: image.imageUrl }],
      ]);
    });
    expect(r.warnings).toEqual([]);
    expect(r.restored(101)).toEqual([10, NEW, 11, 12, 13, 20]);
    expect(r.field(`activities/page_${NEW}/page.xml`, "name")).toBe("Fresh & new");
    expect(r.field(`activities/page_${NEW}/page.xml`, "content")).toContain('<p>Hi</p>\n<p><img src="@@PLUGINFILE@@/');
    expect(r.manifest).toContain(`<name>page_${NEW}_included</name>`);
    expect(r.field("sections/section_101/section.xml", "sequence")).toBe(`10,${NEW},11,12,13,20`);
    // The image is registered for the new page and listed for restore
    const files = vfsText(r.out, "files.xml")!;
    const copy = files.match(/<file id="(\d+)">(?:(?!<\/file>).)*<\/file>/)!;
    expect(copy[0]).toContain(`<contextid>${NEW}</contextid>`);
    expect(vfsText(r.out, `activities/page_${NEW}/inforef.xml`)).toContain(`<id>${copy[1]}</id>`);
    expect(r.differing.sort()).toEqual(["files.xml", "moodle_backup.xml", "sections/section_101/section.xml"]);
  });

  it("keeps a plus sign in the name of a shared image", async () => {
    const r = await roundtrip((c) =>
      addPage(c, "Plus", c.page("P10").section_id!, 99, [
        ["image", { imageUrl: "https://m.example/pluginfile.php/77/mod_page/content/0/a%2Bb.png" }],
      ])
    );
    expect(r.field(`activities/page_${NEW}/page.xml`, "content")).toContain('src="@@PLUGINFILE@@/a%2Bb.png"');
    expect(vfsText(r.out, "files.xml")!.match(/<filename>a\+b\.png</g)).toHaveLength(2);
  });

  it("creates an H5P activity for a page with questions", async () => {
    const r = await roundtrip((c) =>
      addPage(c, "Quiz", c.page("P40").section_id!, -1, [["text", { html: "<p>Above</p>" }], ASK, TF])
    );
    expect(r.warnings).toEqual([]);
    expect(r.restored(103)).toEqual([NEW, 40, 50, 51]);
    const path = `activities/hvp_${NEW}/hvp.xml`;
    expect(r.field(path, "intro")).toBe("<p>Above</p>");
    expect(r.field(path, "machine_name")).toBe("H5P.Column");
    expect(r.field(path, "minor_version")).toBe("22");
    const [mcEntry, tfEntry] = r.h5p(NEW).content;
    expect(mcEntry.content.params.question).toBe("<p>New &amp; &lt;ask&gt;?</p>");
    expect(mcEntry.content.params.answers.map((a: { correct: boolean }) => a.correct)).toEqual([false, true]);
    // Button texts come from the course's own questions
    expect(mcEntry.content.params.UI.checkAnswerButton).toBe("Check it");
    expect(tfEntry.content.params.correct).toBe("false");
    expect(r.h5p(50)).toEqual(H5P_50);
  });

  it("creates a forum, and turns a page that got one into a forum", async () => {
    const r = await roundtrip((c) => {
      addPage(c, "Talk", c.page("P40").section_id!, -1, [["text", { html: "<p>Discuss</p>" }], ["forum", {}]]);
      c.components.push({ ...c.on("P40")[0]!, id: "f", type: "forum", position: 9, props: {} } as PageComponent);
    });
    expect(r.warnings).toEqual([]);
    expect(r.restored(103)).toEqual([NEW, 40, 50, 51]);
    for (const [id, intro] of [[NEW, "<p>Discuss</p>"], [40, "<p>Forty</p>"]] as const) {
      expect(r.field(`activities/forum_${id}/forum.xml`, "intro")).toBe(intro);
      expect(r.field(`activities/forum_${id}/forum.xml`, "type")).toBe("general");
      expect(r.out.has(`activities/forum_${id}/grading.xml`)).toBe(true);
    }
  });

  it("writes real buttons, embeddable links and marked places for missing media", async () => {
    const r = await roundtrip((c) =>
      addPage(c, "Media", c.page("P40").section_id!, 99, [
        ["button", { url: "https://a.example/?x=1&y=2" }],
        ["button", { align: "left" }],
        ["image", {}],
        ["video", { url: "https://youtu.be/dQw4w9WgXcQ" }],
        ["video", { url: "https://x.sharepoint.com/:v:/s/Site/bad" }],
      ])
    );
    const html = r.field(`activities/page_${NEW}/page.xml`, "content");
    expect(html).toContain('<a class="btn btn-primary" href="https://a.example/?x=1&amp;y=2"');
    expect(html).toContain('<p style="text-align: left;"><span class="btn btn-primary">כפתור</span></p>');
    expect(html).toContain('<img src="@@PLUGINFILE@@/cb-placeholder-image.png"');
    const { sha1 } = PLACEHOLDER_IMAGES.image;
    const stored = r.out.get(`files/${sha1.slice(0, 2)}/${sha1}`)!;
    expect(await sha1Hex(new Uint8Array(stored).buffer)).toBe(sha1);
    expect(vfsText(r.out, "files.xml")).toContain(`<contenthash>${sha1}</contenthash>`);
    expect(html).toContain('src="https://www.youtube.com/embed/dQw4w9WgXcQ"');
    expect(html).not.toContain('<iframe src="https://x.sharepoint.com');
    expect(r.warnings).toHaveLength(3);
  });

  it("creates a lesson between others and numbers them again", async () => {
    const r = await roundtrip((c) => {
      const first = c.tree.sections.find((s) => s.title === "Lesson 1")!;
      c.tree.sections.push({ ...first, id: "s-new", title: "Lesson 1b", position: first.position + 0.5 });
      addPage(c, "B", "s-new", 1, [["text", { html: "<p>b</p>" }]]);
      addPage(c, "A", "s-new", 0, []);
      addPage(c, "Board", "s-new", 2, [["banner", {}], ["interactive_video", {}]]);
    });
    expect(r.restored(NEW)).toEqual([NEW, NEW + 1]);
    expect(r.field(`activities/page_${NEW}/page.xml`, "name")).toBe("A");
    const number = (id: number) => r.field(`sections/section_${id}/section.xml`, "number");
    expect([101, NEW, 102, 103, 104].map(number)).toEqual(["1", "2", "3", "4", "5"]);
    expect(r.field(`activities/page_${NEW}/module.xml`, "sectionnumber")).toBe("2");
    expect(r.field("activities/page_40/module.xml", "sectionnumber")).toBe("4");
    expect(r.manifest).toContain(`<name>section_${NEW}_included</name>`);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain("Board");
  });

  it("puts a page inside the subsection of the page before it", async () => {
    const r = await roundtrip((c) =>
      addPage(c, "In folder", c.page("P21").section_id!, 99, [["text", { html: "<p>x</p>" }]])
    );
    expect(r.restored(109)).toEqual([21, NEW]);
    expect(r.changes.join()).toContain('בתוך "Folder"');
    expect(r.manifest).toContain("<insubsection>1</insubsection>");
  });

  it("turns a page that got questions into H5P in the same place, links included", async () => {
    const r = await roundtrip((c) => {
      const base = c.on("P40")[0]!;
      c.components.push({ ...base, id: "q", type: ASK[0], position: 9, props: ASK[1] } as PageComponent);
      const label = c.on("L12")[0]!;
      label.props = { html: '<p><a href="$@PAGEVIEWBYID*40@$">go</a></p>' };
    });
    expect(r.warnings).toEqual([]);
    expect(r.restored(103)).toEqual([40, 50, 51]);
    expect(r.out.has("activities/page_40/page.xml")).toBe(false);
    expect(r.field("activities/hvp_40/hvp.xml", "name")).toBe("P40");
    expect(r.field("activities/hvp_40/hvp.xml", "intro")).toBe("<p>Forty</p>");
    expect(r.h5p(40).content).toHaveLength(1);
    expect(r.field("activities/hvp_40/module.xml", "modulename")).toBe("hvp");
    expect(r.manifest).not.toContain("page_40");
    expect(r.manifest).toContain("<name>hvp_40_included</name>");
    expect(r.field("activities/label_12/label.xml", "intro")).toContain("$@HVPVIEWBYID*40@$");
  });
});

describe("notes boards and word clouds", () => {
  const NEW = 900000000;
  const lesson = COURSE.find((s) => s.name === "Lesson 3")!;
  const BOARD: FakeActivity = {
    id: 60,
    type: "board",
    name: "B60",
    body:
      `<intro>${esc("<p>Fill it</p>")}</intro><background_color>ABCDEF</background_color><sortby>1</sortby><postby>1700000000</postby>` +
      `<grade>50.00000</grade><columns>` +
      ["כותרת", "Pros &amp; more"].map((n, i) => `<column id="${i + 1}"><boardid>1060</boardid><name>${n}</name><notes></notes></column>`).join("") +
      `</columns>`,
  };
  const CLOUD: FakeActivity = {
    id: 61,
    type: "wordcloud",
    name: "W61",
    body:
      `<intro>${esc('<p>One word?</p><script>start("$1", "@@PLUGINFILE@@/a%20%281%29.png");</script>')}</intro><timeclose>1700000000</timeclose>` +
      `<usemonocolor>0</usemonocolor><monocolor>1</monocolor><monocolorhex>112233</monocolorhex>`,
  };
  const boardProps = (...titles: string[]) => ({
    columns: titles.map((title) => ({ id: crypto.randomUUID(), title, items: [] })),
  });
  const add = (c: Course, title: string, section: string, parts: [string, object][]) => {
    const id = `new-${title}`;
    c.tree.pages.push({ ...c.page("P13"), id, title, section_id: section, position: 99 });
    parts.forEach(([type, props], i) =>
      c.components.push({ ...c.on("P13")[0]!, id: `${id}-${i}`, page_id: id, type, position: i, props } as PageComponent)
    );
  };
  const withOriginals = async (run: () => Promise<void>) => {
    lesson.activities.push(BOARD, CLOUD);
    try {
      await run();
    } finally {
      lesson.activities.splice(-2);
    }
  };
  const text: [string, object] = ["text", { html: "<p>Go</p>" }];

  it("creates both without originals to copy, and turns existing pages into them", async () => {
    const r = await roundtrip((c) => {
      add(c, "New board", c.page("P40").section_id!, [text, ["notes_board", boardProps("For & against", "", "C")]]);
      add(c, "New cloud", c.page("P40").section_id!, [text, ["word_cloud", { centerWord: "" }]]);
      const on = (title: string, type: string, props: object) =>
        c.components.push({ ...c.on(title)[0]!, id: type, type, position: 9, props } as PageComponent);
      on("P13", "notes_board", {});
      on("P40", "word_cloud", { centerWord: "Sun" });
    });
    const board = `activities/board_${NEW}/board.xml`;
    expect(r.field(board, "intro")).toBe("<p>Go</p>");
    expect(r.field(board, "grade")).toBe("0.00000");
    const names = (path: string) =>
      [...vfsText(r.out, path)!.matchAll(/<column [\s\S]*?<name>(.*?)<\/name>/g)].map((m) => m[1]);
    expect(names(board)).toEqual(["For &amp; against", "כותרת", "C"]);
    expect(names("activities/board_13/board.xml")).toEqual(["כותרת", "כותרת", "כותרת"]);
    expect(r.field(`activities/wordcloud_${NEW + 1}/wordcloud.xml`, "intro")).toBe("<p>Go</p>");
    expect(r.field("activities/board_13/board.xml", "intro")).toBe("<p>Thirteen</p>");
    expect(r.field("activities/wordcloud_40/wordcloud.xml", "intro")).toBe("<p>Forty</p>");
    expect(r.out.has("activities/page_13/page.xml")).toBe(false);
    expect(r.restored(103)).toEqual([40, 50, 51, NEW, NEW + 1]);
    expect(vfsText(r.out, `activities/board_${NEW}/grades.xml`)).not.toContain("<grade_item ");
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain("מילה מרכזית");
  });

  it("copies settings from the course's own board and word cloud, but not their dates", () =>
    withOriginals(async () => {
      const r = await roundtrip((c) => {
        add(c, "New board", c.page("P13").section_id!, [["notes_board", boardProps("A")]]);
        add(c, "New cloud", c.page("P13").section_id!, [["word_cloud", {}]]);
      });
      const board = `activities/board_${NEW}/board.xml`;
      expect(["background_color", "sortby", "grade", "postby"].map((t) => r.field(board, t))).toEqual([
        "ABCDEF",
        "1",
        "50.00000",
        "0",
      ]);
      const cloud = `activities/wordcloud_${NEW + 1}/wordcloud.xml`;
      expect(["monocolorhex", "usemonocolor", "timeclose"].map((t) => r.field(cloud, t))).toEqual(["112233", "0", "0"]);
      expect(r.warnings).toEqual([]);
    }));

  it("imports both and writes back only what was edited", () =>
    withOriginals(async () => {
      expect((await roundtrip()).differing).toEqual([]);
      db.rows = {};
      const titles = await roundtrip((c) => {
        const props = c.on("B60").find((x) => x.type === "notes_board")!.props as { columns: { title: string }[] };
        props.columns[0]!.title = "First $& <one>";
      });
      expect(titles.differing).toEqual(["activities/board_60/board.xml"]);
      expect(vfsText(titles.out, "activities/board_60/board.xml")).toBe(
        vfsText(buildArchive(), "activities/board_60/board.xml")!.replace(">כותרת<", () => ">First $&amp; &lt;one&gt;<")
      );
      db.rows = {};
      const code = '<script>start("$1", "@@PLUGINFILE@@/a%20%281%29.png");</script>';
      const cloud = await roundtrip((c) => {
        expect(c.on("W61").map((x) => x.type)).toContain("word_cloud");
        c.on("W61").find((x) => x.type === "text")!.props = { html: "<p>Two words?</p>" };
      });
      expect(cloud.differing).toEqual(["activities/wordcloud_61/wordcloud.xml"]);
      // Code that Course Builder does not show is kept
      expect(cloud.field("activities/wordcloud_61/wordcloud.xml", "intro")).toBe(
        `<p>Two words?</p>\n${code}`
      );
      db.rows = {};
      const added = await roundtrip((c) => {
        const text = c.on("W61").find((x) => x.type === "text")!;
        text.props = { html: `<p>More</p>${code.replace("%281%29", "(1)")}` };
      });
      expect(added.field("activities/wordcloud_61/wordcloud.xml", "intro")).toBe(`<p>More</p>${code}`);
    }));
});

describe("a course created here", () => {
  it("exports into an empty course with the home page, lessons, questions and a forum", async () => {
    const page = (id: string, section_id: string | null, position: number, title: string) => ({ id, section_id, position, title });
    const tree = {
      course: { id: "c", title: 'Law & "Order"' },
      sections: [
        { id: "s2", title: "Second", position: 1 },
        { id: "s1", title: "First", position: 0 },
      ],
      pages: [
        page("h", null, 0, "עמוד ראשי"),
        page("p1", "s1", 0, "1.1"),
        page("p2", "s1", 1, "1.2"),
        page("p3", "s2", 0, "2.1"),
      ],
    } as unknown as CourseTree;
    const ask = { questionType: "yes_no", prompt: "So?", correctOptionId: "__correct" };
    const text = (html: string) => ({ type: "text", props: { html } });
    const { vfs: base, bindings } = newCourseBase(tree, "x.mbz");
    const r = buildMbzExport({
      vfs: base,
      bindings,
      tree,
      componentsByPage: new Map([
        ["h", [{ type: "banner", props: {} }, text("<p>Welcome</p>")]],
        ["p1", [text("<p>One</p>")]],
        ["p2", [{ type: "question", props: ask }]],
        ["p3", [{ type: "forum", props: {} }]],
      ]),
    });
    expect(r.warnings).toHaveLength(1);
    const { vfs: out } = await extract(new Uint8Array(vfsToMbz(r.vfs)).buffer);
    const again = buildManifest(out, { name: "", sha1: "", sizeBytes: 0 });
    const activity = (cmid: string) => again.activities.find((a) => a.cmid === cmid)!;
    expect(again.sections.map((s) => [s.number, s.name, s.activityRefs.length])).toEqual([
      [0, expect.anything(), 0],
      [1, "First", 2],
      [2, "Second", 1],
    ]);
    expect(again.sections.flatMap((s) => s.activityRefs.map(activity)).map((a) => [a.type, a.name])).toEqual([
      ["page", "1.1"],
      ["hvp", "1.2"],
      ["forum", "2.1"],
    ]);
    expect(vfsText(out, "sections/section_800000000/section.xml")).toContain("Welcome");
    expect(vfsText(out, "files.xml")).toMatch(/<filearea>section<\/filearea>\s*<itemid>800000000</);
    // Importing our own file again gives an empty banner back
    const home = mapMbzToCourse(again, out).pages.find((p) => p.isCourseHome)!;
    expect(home.components[0]).toMatchObject({ type: "banner", props: { imageUrl: "" } });
    const hvpDir = again.activities.find((a) => a.type === "hvp")!.rawXmlPath.replace("/hvp.xml", "");
    expect(vfsText(out, `${hvpDir}/grades.xml`)).toContain("<itemmodule>hvp</itemmodule>");
    expect(out.has("gradebook.xml")).toBe(false);
  });
});

describe("buildMbzExport: H5P", () => {
  it("edits a question in place and keeps its settings, bold text and feedback", async () => {
    const r = await roundtrip((c) => {
      const [first, , truth] = questionsOn(c, "H50");
      q(first!).prompt = "First, $1 & <why>?";
      q(first!).options[1]!.text = "Dark Blue";
      q(first!).correctOptionId = q(first!).options[1]!.id;
      q(truth!).correctOptionId = "__incorrect";
    });
    expect(r.differing).toEqual(["activities/hvp_50/hvp.xml"]);
    expect(r.warnings).toEqual([]);
    const [first, second, third, truth] = r.h5p(50).content.map((e: { content: unknown }) => e.content);
    expect(first.params.question).toBe("<p><strong>First, $1 &amp; &lt;why&gt;?</strong></p>");
    expect(first.params.answers).toEqual([
      { ...FIRST_50.params.answers[0], correct: false },
      { ...FIRST_50.params.answers[1], correct: true, text: "<div>Dark Blue</div>" },
    ]);
    expect(first.params.UI).toEqual({ checkAnswerButton: "Check it" });
    expect(first.params.media.type.library).toBe("H5P.Image 1.1");
    expect(second).toEqual(drag);
    expect(third).toEqual(H5P_50.content[2]!.content);
    expect(truth.params.correct).toBe("false");
    expect(r.field("activities/hvp_50/hvp.xml", "intro")).toBe("<p>Answer all</p>");
  });

  it("writes what is above the questions to the description only", async () => {
    const r = await roundtrip((c) => {
      const text = c.on("H50").find((x) => x.type === "text")!;
      text.props = { html: "<p>Answer all, please</p>" };
      c.components.push({ ...text, id: "v", type: "video", position: 0.5, props: { url: "https://v.example/1" } });
    });
    const intro = r.field("activities/hvp_50/hvp.xml", "intro");
    expect(intro).toContain("<p>Answer all, please</p>");
    expect(intro).toContain('src="https://v.example/1"');
    expect(intro).not.toContain("ידנית");
    expect(r.h5p(50)).toEqual(H5P_50);
    expect(r.warnings).toEqual([]);
  });

  it("warns about a description Moodle would hide", async () => {
    const r = await roundtrip((c) => {
      const text = c.on("H50").find((x) => x.type === "text")!;
      Object.assign(text, { type: "video", props: { url: "https://v.example/1" } });
    });
    expect(r.warnings.join()).toContain("רק סרטון");
  });

  it("adds, deletes and reorders questions around content it cannot show", async () => {
    const r = await roundtrip((c) => {
      const [first, second, truth] = questionsOn(c, "H50");
      c.components.splice(c.components.indexOf(first!), 1);
      truth!.position = 10;
      second!.position = 12;
      const add = (id: string, position: number, props: AnyQuestion) =>
        c.components.push({ ...second!, id, position, props: props as never });
      add("n1", 11, {
        questionType: "multiple_choice",
        prompt: "Brand new",
        options: [{ id: "a", text: "One" }, { id: "b", text: "Two" }, { id: "c", text: "Three" }],
        correctOptionId: "a,c",
        explanation: "Because",
      });
      add("n2", 13, { questionType: "yes_no", prompt: "New truth", options: [], correctOptionId: "__correct" });
    });
    const json = r.h5p(50);
    expect(prompts(json)).toEqual([
      "drag",
      "<p>Is it so?</p>",
      "<p>Brand new</p>",
      "<p>Second one here?</p>",
      "<p>New truth</p>",
    ]);
    const made = json.content[2].content;
    expect(made.library).toBe("H5P.MultiChoice 1.16");
    expect(made.params.answers.map((a: { correct: boolean }) => a.correct)).toEqual([true, false, true]);
    expect(made.params.answers[0].tipsAndFeedback.chosenFeedback).toBe("<div>Because</div>");
    expect(made.params.answers[1].tipsAndFeedback.chosenFeedback).toBe("");
    // Settings and buttons are copied, the other question's picture and id are not
    expect(made.params.UI).toEqual({ checkAnswerButton: "Check it" });
    expect(made.params.media.type).toEqual({ params: {} });
    expect(made.subContentId).not.toBe("1b4e28ba-2fa1-4d3b-a3f5-ef19b5a7633b");
    expect(made.metadata.title).toBe("Brand new");
    expect(json.content[4].content.params).toMatchObject({ correct: "true", l10n: { trueText: "T" } });
    expect(r.warnings).toEqual([]);
  });

  it("edits a standalone question but cannot add to it or empty an activity", async () => {
    const r = await roundtrip((c) => {
      const [alone] = questionsOn(c, "H51");
      q(alone!).prompt = "Rewritten from scratch";
      c.components.push({ ...alone!, id: "x", position: 9, props: { ...alone!.props, prompt: "Extra" } });
      for (const x of questionsOn(c, "H50")) c.components.splice(c.components.indexOf(x), 1);
    });
    expect(r.h5p(51).question).toBe("<h3>Rewritten from scratch</h3>\n");
    expect(r.h5p(51).answers).toHaveLength(2);
    expect(r.warnings.join()).toContain('"H51": פעילות H5P זו מכילה פריט אחד בלבד');
    // The drag activity remains, so H50 is not empty
    expect(prompts(r.h5p(50))).toEqual(["drag"]);
  });

  it("points out a new question without a right answer", async () => {
    const r = await roundtrip((c) => {
      const [first] = questionsOn(c, "H50");
      c.components.push({
        ...first!,
        id: "x",
        position: 9,
        props: { questionType: "single_choice", prompt: "Zzz", options: [{ id: "a", text: "A" }] },
      });
    });
    expect(r.warnings.join()).toContain('"H50": שאלה 4: לא נבחרה תשובה נכונה');
  });
});
