import { describe, expect, it } from "vitest";
import { patchBackupManifest, refreshArchiveIndex } from "./manifest";
import { encodeVfsText, patchActivityXmlField } from "./write";
import { vfsText } from "./extract";
import type { MbzVfs } from "./types";

const activity = (cmid: number, section: number, mod = "page") => `
        <activity>
          <moduleid>${cmid}</moduleid>
          <sectionid>${section}</sectionid>
          <modulename>${mod}</modulename>
          <title>T${cmid}</title>
          <directory>activities/${mod}_${cmid}</directory>
        </activity>`;
const section = (id: number) => `
        <section>
          <sectionid>${id}</sectionid>
          <title>S${id}</title>
          <directory>sections/section_${id}</directory>
        </section>`;
const setting = (level: string, name: string) => `
      <setting>
        <level>${level}</level>
        <${level}>${name}</${level}>
        <name>${name}_included</name>
        <value>1</value>
      </setting>`;

const XML = `<moodle_backup><information><contents>
      <activities>${activity(10, 1)}${activity(11, 1, "forum")}${activity(12, 1)}${activity(20, 2)}
      </activities>
      <sections>${section(1)}${section(2)}
      </sections>
      <course><title>C</title></course>
    </contents>
    <settings>${setting("section", "section_1")}${setting("activity", "page_10")}${setting("activity", "page_12")}${setting("activity", "page_20")}${setting("section", "section_2")}
    </settings></information></moodle_backup>`;

const cmids = (xml: string) => [...xml.matchAll(/<moduleid>(\d+)</g)].map((m) => m[1]);

describe("patchBackupManifest", () => {
  it("returns the same text when nothing changes", () => {
    expect(patchBackupManifest(XML, {})).toBe(XML);
    expect(
      patchBackupManifest(XML, {
        activityOrder: new Map([["1", ["10", "11", "12"]]]),
        sectionOrder: ["1", "2"],
      })
    ).toBe(XML);
  });

  it("reorders activities inside their own section only", () => {
    const out = patchBackupManifest(XML, { activityOrder: new Map([["1", ["12", "11", "10"]]]) });
    expect(cmids(out)).toEqual(["12", "11", "10", "20"]);
  });

  it("removes activities and sections together with their settings", () => {
    const out = patchBackupManifest(XML, {
      removedCmids: new Set(["12", "20"]),
      removedSectionIds: new Set(["2"]),
    });
    expect(cmids(out)).toEqual(["10", "11"]);
    expect(out).not.toMatch(/page_12|page_20|section_2/);
    expect(out).toContain("page_10_included");
    expect(out).toContain("section_1_included");
  });

  it("reorders sections and updates titles without touching the course title", () => {
    const out = patchBackupManifest(XML, {
      sectionOrder: ["2", "1"],
      sectionTitles: new Map([["2", "New & $1"]]),
      activityTitles: new Map([["10", "Page"]]),
    });
    expect(out.indexOf("<sectionid>2</sectionid>\n          <title>New &amp; $1")).toBeGreaterThan(0);
    expect(out.indexOf("section_2</directory>")).toBeLessThan(out.indexOf("section_1</directory>"));
    expect(out).toContain("<course><title>C</title></course>");
    expect(out).toContain("<title>Page</title>");
  });
});

describe("patching values that contain $", () => {
  it("writes Moodle link tokens and prices literally", () => {
    const html = `<a href="$@PAGEVIEWBYID*7@$">x</a> $100 $1 $& $'`;
    const out = patchActivityXmlField("<page><content>old</content></page>", "content", html);
    expect(out).toBe(
      "<page><content>&lt;a href=&quot;$@PAGEVIEWBYID*7@$&quot;&gt;x&lt;/a&gt; $100 $1 $&amp; $&apos;</content></page>"
    );
  });
});

describe("refreshArchiveIndex", () => {
  it("updates only sizes of changed files", () => {
    const vfs: MbzVfs = new Map([
      [".ARCHIVE_INDEX", encodeVfsText("Moodle archive file index. Count: 3\na/\td\t0\t?\na/x\tf\t1\t5\na/y\tf\t2\t5\n")],
      ["a/x", encodeVfsText("four")],
      ["a/y", encodeVfsText("22")],
    ]);
    refreshArchiveIndex(vfs);
    expect(vfsText(vfs, ".ARCHIVE_INDEX")).toBe(
      "Moodle archive file index. Count: 3\na/\td\t0\t?\na/x\tf\t4\t5\na/y\tf\t2\t5\n"
    );
  });
});
