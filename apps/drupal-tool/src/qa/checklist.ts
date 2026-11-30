/**
 * The QA checklist: the rules every page on the Innovative Learning site is
 * checked against. The checks read their settings from here, and the same data
 * renders the checklist view and the exported checklist document.
 *
 * Colours are `#rrggbb`, lowercase.
 */

import type { SectionId, Severity } from "./types";

export const SITE_ORIGIN = "https://innovative-learning.tau.ac.il";
export const SITE_HOST = "innovative-learning.tau.ac.il";

export type ColorRole = "body" | "heading" | "link" | "button";

export type QaChecklist = {
  version: string;
  colors: Record<ColorRole, string[]> & {
    /** Max colour distance (0 to 441) that still counts as the same colour. */
    tolerance: number;
    /** Minimum WCAG contrast ratio for text. */
    minContrast: number;
  };
  links: {
    requireHttps: boolean;
    filesOpenInNewTab: boolean;
    /** Hosts that should not be linked anymore (old or staging sites). */
    blockedHosts: string[];
    /** File extensions treated as downloads. */
    fileExtensions: string[];
  };
  text: {
    preferredSpellings: { wrong: string; right: string }[];
    bannedPhrases: string[];
    forbidDashes: boolean;
  };
  structure: {
    requireH1: boolean;
  };
};

export const DEFAULT_CHECKLIST: QaChecklist = {
  version: "2026-11-29",
  colors: {
    body: ["#000000"],
    // Theme colours seen on the live site. Confirm with the content team.
    heading: ["#000000", "#00c0f3", "#0ac2f3", "#2b2b2b", "#333333"],
    link: ["#000000", "#00c0f3", "#0ac2f3", "#0071bc", "#0645ad", "#1a0dab"],
    button: ["#ffffff", "#000000"],
    tolerance: 24,
    minContrast: 4.5,
  },
  links: {
    requireHttps: true,
    filesOpenInNewTab: true,
    blockedHosts: [],
    fileExtensions: ["pdf", "doc", "docx", "ppt", "pptx", "xls", "xlsx", "zip"],
  },
  text: {
    preferredSpellings: [
      { wrong: "אוניברסיטת ת\"א", right: "אוניברסיטת תל אביב" },
      { wrong: "תל-אביב", right: "תל אביב" },
    ],
    bannedPhrases: ["לורם איפסום", "lorem ipsum", "TODO", "טקסט לדוגמה"],
    forbidDashes: false,
  },
  structure: {
    requireH1: true,
  },
};

/** One rule as people read it: in the checklist view, the export and the report. */
export type ChecklistRule = {
  id: string;
  section: SectionId;
  severity: Severity;
  title: string;
  description: string;
  automated: "auto" | "ai" | "manual";
};

/** Hebrew descriptions of every rule the checks use. */
export function checklistRules(c: QaChecklist = DEFAULT_CHECKLIST): ChecklistRule[] {
  const list = (xs: string[]) => xs.join(", ");
  return [
    // Text
    {
      id: "text.spelling",
      section: "text",
      severity: "error",
      title: "אין שגיאות כתיב או הקלדה",
      description: "כל הטקסט בעמוד נבדק לשגיאות כתיב, דקדוק ופיסוק בעברית ובאנגלית.",
      automated: "ai",
    },
    {
      id: "text.spaces",
      section: "text",
      severity: "warning",
      title: "רווחים תקינים",
      description: "אין רווח כפול, אין רווח לפני סימן פיסוק ויש רווח אחרי סימן פיסוק.",
      automated: "auto",
    },
    {
      id: "text.repeated-word",
      section: "text",
      severity: "warning",
      title: "אין מילה כפולה",
      description: "אותה מילה לא מופיעה פעמיים ברצף.",
      automated: "auto",
    },
    {
      id: "text.brackets",
      section: "text",
      severity: "warning",
      title: "סוגריים ומירכאות סגורים",
      description: "לכל סוגר פותח יש סוגר סוגר, ומספר המירכאות זוגי.",
      automated: "auto",
    },
    {
      id: "text.mixed-script",
      section: "text",
      severity: "warning",
      title: "אין אותיות לועזיות בתוך מילה עברית",
      description: "בדרך כלל זו טעות בשפת המקלדת.",
      automated: "auto",
    },
    {
      id: "text.preferred-spelling",
      section: "text",
      severity: "warning",
      title: "כתיב אחיד",
      description:
        c.text.preferredSpellings.length > 0
          ? `משתמשים בכתיב המועדף: ${c.text.preferredSpellings.map((p) => `${p.right} (לא ${p.wrong})`).join("; ")}.`
          : "אין כרגע כללי כתיב מועדף.",
      automated: "auto",
    },
    {
      id: "text.banned",
      section: "text",
      severity: "error",
      title: "אין טקסט זמני",
      description: `אסור שיופיעו: ${list(c.text.bannedPhrases)}.`,
      automated: "auto",
    },
    ...(c.text.forbidDashes
      ? [
          {
            id: "text.dashes",
            section: "text" as const,
            severity: "info" as const,
            title: "בלי קו מפריד ארוך",
            description: "לא משתמשים בקו מפריד ארוך או בינוני. במקומו נקודה, פסיק או נקודתיים.",
            automated: "auto" as const,
          },
        ]
      : []),
    // Colours
    {
      id: "colors.body",
      section: "colors",
      severity: "error",
      title: "טקסט רגיל בצבע שחור",
      description: `צבע הטקסט הרגיל: ${list(c.colors.body)}.`,
      automated: "auto",
    },
    {
      id: "colors.heading",
      section: "colors",
      severity: "warning",
      title: "כותרות בצבעים המאושרים",
      description: `צבעי כותרות מותרים: ${list(c.colors.heading)}.`,
      automated: "auto",
    },
    {
      id: "colors.link",
      section: "colors",
      severity: "warning",
      title: "קישורים בצבעים המאושרים",
      description: `צבעי קישורים מותרים: ${list(c.colors.link)}.`,
      automated: "auto",
    },
    {
      id: "colors.inline-broken",
      section: "colors",
      severity: "error",
      title: "אין הגדרת צבע שבורה",
      description: "אין ערכי צבע ריקים או לא תקינים בעיצוב שהוגדר ידנית (למשל color:#).",
      automated: "auto",
    },
    {
      id: "colors.contrast",
      section: "colors",
      severity: "warning",
      title: "ניגודיות מספקת",
      description: `יחס ניגודיות של ${c.colors.minContrast}:1 לפחות בין הטקסט לרקע.`,
      automated: "auto",
    },
    // Links
    {
      id: "links.broken",
      section: "links",
      severity: "error",
      title: "כל הקישורים עובדים",
      description: "כל קישור נפתח בלי שגיאה (לא 404, לא 500, לא פג זמן).",
      automated: "auto",
    },
    {
      id: "links.malformed",
      section: "links",
      severity: "error",
      title: "כתובת קישור תקינה",
      description: "אין http://mailto:, אין קישור ריק או # בלבד, אין javascript:.",
      automated: "auto",
    },
    {
      id: "links.redirect",
      section: "links",
      severity: "info",
      title: "בלי הפניות מיותרות",
      description: "קישור מוביל ישירות לכתובת הסופית ולא דרך הפניה.",
      automated: "auto",
    },
    {
      id: "links.https",
      section: "links",
      severity: c.links.requireHttps ? "warning" : "info",
      title: "קישורים מאובטחים",
      description: "קישורים משתמשים ב-https.",
      automated: "auto",
    },
    {
      id: "links.encoding",
      section: "links",
      severity: "info",
      title: "כתובת בלי רווחים",
      description: "אין רווחים בכתובת הקישור (שם קובץ עם רווח עלול להישבר בהעתקה ובמייל).",
      automated: "auto",
    },
    {
      id: "links.file-new-tab",
      section: "links",
      severity: "info",
      title: "קבצים נפתחים בלשונית חדשה",
      description: `קישורים לקבצים (${list(c.links.fileExtensions)}) נפתחים בלשונית חדשה.`,
      automated: "auto",
    },
    {
      id: "links.admin",
      section: "links",
      severity: "error",
      title: "אין קישור לעמודי ניהול",
      description: "אין קישורים לעמודי עריכה או התחברות של דרופל (node/123/edit, user/login).",
      automated: "auto",
    },
    {
      id: "links.blocked-host",
      section: "links",
      severity: "warning",
      title: "אין קישור לאתרים ישנים",
      description:
        c.links.blockedHosts.length > 0
          ? `אין קישורים אל: ${list(c.links.blockedHosts)}.`
          : "אין כרגע רשימת אתרים חסומים.",
      automated: "auto",
    },
    {
      id: "links.content-type",
      section: "links",
      severity: "warning",
      title: "הקובץ מתאים לקישור",
      description: "קישור ל-PDF או לקובץ אחר מחזיר את הקובץ ולא עמוד אינטרנט.",
      automated: "auto",
    },
    {
      id: "links.not-found-page",
      section: "links",
      severity: "error",
      title: "הקישור לא מוביל לעמוד \"לא נמצא\"",
      description: "הקישור מוביל לעמוד קיים ולא לעמוד השגיאה של האתר.",
      automated: "auto",
    },
    {
      id: "links.inconsistent",
      section: "links",
      severity: "info",
      title: "קישורים עקביים",
      description: "אותו טקסט קישור מוביל תמיד לאותה כתובת.",
      automated: "auto",
    },
    {
      id: "links.target-match",
      section: "links",
      severity: "warning",
      title: "הקישור מוביל לעמוד הנכון",
      description: "טקסט הקישור מתאים לכותרת העמוד שהוא פותח.",
      automated: "ai",
    },
    // Structure
    {
      id: "structure.h1",
      section: "structure",
      severity: "warning",
      title: "יש כותרת לעמוד",
      description: "לעמוד יש כותרת ראשית אחת.",
      automated: "auto",
    },
    {
      id: "structure.empty",
      section: "structure",
      severity: "info",
      title: "אין פסקאות ריקות",
      description: "אין פסקאות ריקות שיוצרות רווח לא רצוי.",
      automated: "auto",
    },
    {
      id: "structure.image-alt",
      section: "structure",
      severity: "warning",
      title: "לתמונות יש טקסט חלופי",
      description: "לכל תמונה בתוכן יש תיאור (alt) לנגישות.",
      automated: "auto",
    },
    // Spec
    {
      id: "spec.missing",
      section: "spec",
      severity: "error",
      title: "כל התוכן מהמסמך מופיע בעמוד",
      description: "כל פסקה במסמך ההנחיות מופיעה בעמוד החי.",
      automated: "auto",
    },
    {
      id: "spec.changed",
      section: "spec",
      severity: "warning",
      title: "הנוסח זהה למסמך",
      description: "פסקאות בעמוד זהות לנוסח במסמך ההנחיות.",
      automated: "auto",
    },
    {
      id: "spec.extra",
      section: "spec",
      severity: "info",
      title: "אין תוכן שלא מופיע במסמך",
      description: "פסקאות בעמוד שלא מופיעות במסמך ההנחיות.",
      automated: "auto",
    },
    {
      id: "spec.link",
      section: "spec",
      severity: "error",
      title: "הקישורים תואמים למסמך",
      description: "כל קישור במסמך ההנחיות קיים בעמוד ומוביל לאותה כתובת.",
      automated: "auto",
    },
    {
      id: "spec.requirement",
      section: "spec",
      severity: "warning",
      title: "הדרישות במסמך מתקיימות",
      description: "דרישות שכתובות במילים (למשל \"הכפתור מוביל לטופס ההרשמה\") מתקיימות בעמוד.",
      automated: "ai",
    },
  ];
}

export const SECTION_LABELS: Record<SectionId, string> = {
  text: "טקסט",
  colors: "צבעים",
  links: "קישורים",
  structure: "מבנה",
  spec: "התאמה למסמך",
};

/** Outline colour per section; used in the report headers and preview marks. */
export const SECTION_COLORS: Record<SectionId, { hex: string; soft: string }> = {
  text: { hex: "#6366f1", soft: "rgba(99, 102, 241, 0.14)" },
  colors: { hex: "#db2777", soft: "rgba(219, 39, 119, 0.14)" },
  links: { hex: "#2563eb", soft: "rgba(37, 99, 235, 0.14)" },
  structure: { hex: "#0d9488", soft: "rgba(13, 148, 136, 0.14)" },
  spec: { hex: "#d97706", soft: "rgba(217, 119, 6, 0.14)" },
};

export const SEVERITY_LABELS: Record<Severity, string> = {
  error: "שגיאה",
  warning: "אזהרה",
  info: "הערה",
};

export function ruleById(id: string, c: QaChecklist = DEFAULT_CHECKLIST): ChecklistRule | undefined {
  return checklistRules(c).find((r) => r.id === id);
}
