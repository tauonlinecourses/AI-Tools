/**
 * The backup of an empty Moodle 4.5 course, for courses that were not imported from Moodle.
 *
 * Written from a TAU course backup with everything specific taken out: names, ids, site id, dates,
 * users, enrolments, roles, blocks, activities and questions. There is no gradebook.xml on purpose:
 * Moodle then leaves the gradebook of the course it restores into as it is.
 *
 * After a big Moodle upgrade, update the versions below from a fresh backup's moodle_backup.xml.
 */
import type { MbzVfs } from "./types";
import { encodeVfsText, escapeXmlText } from "./write";

const MOODLE = {
  version: "2024100711.01",
  release: "4.5.11+ (Build: 20260427)",
  backupVersion: "2024100700",
  backupRelease: "4.5",
  wwwroot: "https://moodle.tau.ac.il",
};

/** The course's general section, which holds the home page. */
export const EMPTY_COURSE_HOME_SECTION_ID = "800000000";
const COURSE_ID = "800000000";
const COURSE_CONTEXT_ID = "800000000";
const NULL = "$@NULL@$";

/** As in a backup without users; what is on has an empty file below. */
const ROOT_SETTINGS: Record<string, number> = {
  imscc11: 0,
  users: 0,
  anonymize: 0,
  role_assignments: 0,
  activities: 1,
  blocks: 0,
  files: 1,
  filters: 1,
  comments: 0,
  badges: 1,
  calendarevents: 1,
  userscompletion: 0,
  logs: 0,
  grade_histories: 0,
  questionbank: 1,
  groups: 1,
  competencies: 1,
  customfield: 1,
  contentbankcontent: 1,
  xapistate: 0,
  legacyfiles: 1,
};

/** Files Moodle expects in every backup, here with nothing in them. */
const EMPTY_FILES: Record<string, string> = {
  "badges.xml": "<badges>\n</badges>",
  "completion.xml": "<course_completion>\n</course_completion>",
  "files.xml": "<files>\n</files>",
  "grade_history.xml": "<grade_history>\n  <grade_grades>\n  </grade_grades>\n</grade_history>",
  "groups.xml":
    "<groups>\n  <groupcustomfields>\n  </groupcustomfields>\n  <groupings>\n    <groupingcustomfields>\n    </groupingcustomfields>\n  </groupings>\n</groups>",
  "outcomes.xml": "<outcomes_definition>\n</outcomes_definition>",
  "questions.xml": "<question_categories>\n</question_categories>",
  "roles.xml": "<roles_definition>\n</roles_definition>",
  "scales.xml": "<scales_definition>\n</scales_definition>",
  "course/calendar.xml": "<events>\n</events>",
  "course/competencies.xml":
    "<course_competencies>\n  <competencies>\n  </competencies>\n  <user_competencies>\n  </user_competencies>\n</course_competencies>",
  "course/completiondefaults.xml": "<course_completion_defaults>\n</course_completion_defaults>",
  "course/contentbank.xml": "<contents>\n</contents>",
  "course/enrolments.xml": "<enrolments>\n  <enrols>\n  </enrols>\n</enrolments>",
  "course/filters.xml":
    "<filters>\n  <filter_actives>\n  </filter_actives>\n  <filter_configs>\n  </filter_configs>\n</filters>",
  "course/inforef.xml": "<inforef>\n</inforef>",
  "course/roles.xml":
    "<roles>\n  <role_overrides>\n  </role_overrides>\n  <role_assignments>\n  </role_assignments>\n</roles>",
};

const setting = (level: "root" | "section", name: string, value: string | number, item = "") =>
  `      <setting>\n        <level>${level}</level>\n${item}        <name>${name}</name>\n        <value>${value}</value>\n      </setting>`;

export function createEmptyCourse({ title, filename }: { title: string; filename: string }): MbzVfs {
  const vfs: MbzVfs = new Map();
  const put = (path: string, xml: string) =>
    void vfs.set(path, encodeVfsText(`<?xml version="1.0" encoding="UTF-8"?>\n${xml}`));
  const now = Math.floor(Date.now() / 1000);
  const name = escapeXmlText(title);
  const file = escapeXmlText(filename);
  const home = `section_${EMPTY_COURSE_HOME_SECTION_ID}`;
  const homeItem = `        <section>${home}</section>\n`;

  // refreshArchiveIndex lists the rest
  vfs.set(
    ".ARCHIVE_INDEX",
    encodeVfsText(`Moodle archive file index. Count: 1\nmoodle_backup.log\tf\t0\t${now}\n`)
  );
  vfs.set("moodle_backup.log", new Uint8Array());

  put(
    "moodle_backup.xml",
    `<moodle_backup>
  <information>
    <name>${file}</name>
    <moodle_version>${MOODLE.version}</moodle_version>
    <moodle_release>${MOODLE.release}</moodle_release>
    <backup_version>${MOODLE.backupVersion}</backup_version>
    <backup_release>${MOODLE.backupRelease}</backup_release>
    <backup_date>${now}</backup_date>
    <mnet_remoteusers>0</mnet_remoteusers>
    <include_files>1</include_files>
    <include_file_references_to_external_content>0</include_file_references_to_external_content>
    <original_wwwroot>${MOODLE.wwwroot}</original_wwwroot>
    <original_site_identifier_hash>course-builder</original_site_identifier_hash>
    <original_course_id>${COURSE_ID}</original_course_id>
    <original_course_format>topics</original_course_format>
    <original_course_fullname>${name}</original_course_fullname>
    <original_course_shortname>${name}</original_course_shortname>
    <original_course_startdate>${now}</original_course_startdate>
    <original_course_enddate>0</original_course_enddate>
    <original_course_contextid>${COURSE_CONTEXT_ID}</original_course_contextid>
    <original_system_contextid>1</original_system_contextid>
    <details>
      <detail backup_id="00000000000000000000000000000000">
        <type>course</type>
        <format>moodle2</format>
        <interactive>1</interactive>
        <mode>10</mode>
        <execution>1</execution>
        <executiontime>0</executiontime>
      </detail>
    </details>
    <contents>
      <activities>
      </activities>
      <sections>
        <section>
          <sectionid>${EMPTY_COURSE_HOME_SECTION_ID}</sectionid>
          <title>0</title>
          <directory>sections/${home}</directory>
          <parentcmid></parentcmid>
          <modname></modname>
        </section>
      </sections>
      <course>
        <courseid>${COURSE_ID}</courseid>
        <title>${name}</title>
        <directory>course</directory>
      </course>
    </contents>
    <settings>
${[
  setting("root", "filename", file),
  ...Object.entries(ROOT_SETTINGS).map(([key, value]) => setting("root", key, value)),
  setting("section", `${home}_included`, 1, homeItem),
  setting("section", `${home}_userinfo`, 0, homeItem),
].join("\n")}
    </settings>
  </information>
</moodle_backup>`
  );

  put(
    `sections/${home}/section.xml`,
    `<section id="${EMPTY_COURSE_HOME_SECTION_ID}">
  <number>0</number>
  <name>${NULL}</name>
  <summary></summary>
  <summaryformat>1</summaryformat>
  <sequence></sequence>
  <visible>1</visible>
  <availabilityjson>${NULL}</availabilityjson>
  <component>${NULL}</component>
  <itemid>${NULL}</itemid>
  <timemodified>${now}</timemodified>
</section>`
  );
  put(`sections/${home}/inforef.xml`, "<inforef>\n</inforef>");

  // Used only when restoring into a new course; merging keeps the target's own settings
  put(
    "course/course.xml",
    `<course id="${COURSE_ID}" contextid="${COURSE_CONTEXT_ID}">
  <shortname>${name}</shortname>
  <fullname>${name}</fullname>
  <idnumber></idnumber>
  <summary></summary>
  <summaryformat>1</summaryformat>
  <format>topics</format>
  <showgrades>1</showgrades>
  <newsitems>0</newsitems>
  <startdate>${now}</startdate>
  <enddate>0</enddate>
  <marker>0</marker>
  <maxbytes>262144000</maxbytes>
  <legacyfiles>0</legacyfiles>
  <showreports>0</showreports>
  <visible>0</visible>
  <groupmode>0</groupmode>
  <groupmodeforce>0</groupmodeforce>
  <defaultgroupingid>0</defaultgroupingid>
  <lang></lang>
  <theme></theme>
  <timecreated>${now}</timecreated>
  <timemodified>${now}</timemodified>
  <requested>0</requested>
  <showactivitydates>1</showactivitydates>
  <showcompletionconditions>1</showcompletionconditions>
  <pdfexportfont>${NULL}</pdfexportfont>
  <enablecompletion>1</enablecompletion>
  <completionnotify>0</completionnotify>
  <category id="1">
    <name></name>
    <description></description>
  </category>
  <tags>
  </tags>
  <customfields>
  </customfields>
  <courseformatoptions>
${[
  ["hiddensections", 1],
  ["coursedisplay", 0],
  ["section0closed", 1],
]
  .map(
    ([option, value]) =>
      `    <courseformatoption>\n      <format>topics</format>\n      <sectionid>0</sectionid>\n      <name>${option}</name>\n      <value>${value}</value>\n    </courseformatoption>`
  )
  .join("\n")}
  </courseformatoptions>
</course>`
  );
  for (const [path, xml] of Object.entries(EMPTY_FILES)) put(path, xml);
  return vfs;
}
