/** End to end on a made-up course: .mbz → import → edit → export → read the .mbz again. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  encodeVfsText,
  extract,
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
  const files = ["hero one.png", "Frame 1.png"].map(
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
    [...manifest.matchAll(/<moduleid>(\d+)<\/moduleid><sectionid>(\d+)</g)]
      .filter((m) => m[2] === String(section))
      .map((m) => Number(m[1]));
  /** The H5P content Moodle would restore. */
  const h5p = (id: number) => JSON.parse(field(`activities/hvp_${id}/hvp.xml`, "json_content"));
  return { ...result, differing, field, manifest, restored, h5p };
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
      c.components.push({ ...base, id: "q", type: "question", position: 9, props: { prompt: "?" } });
      const lesson = c.tree.sections[0]!;
      c.tree.sections.push({ ...lesson, id: "s-new", title: "Extra lesson", position: 9 });
      c.tree.pages.push({ ...c.page("P13"), id: "p-new", title: "Extra page", section_id: "s-new" });
      lesson.opens_at = "2027-01-01";
    });
    const text = r.warnings.join("\n");
    for (const part of ["שאלה", "Extra lesson", "Extra page", "תאריכי"]) {
      expect(text).toContain(part);
    }
    expect(r.field("activities/page_13/page.xml", "content")).toBe("<p>Thirteen</p>");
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
