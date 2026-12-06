export type Locale = "en" | "he";

export const ui = {
  en: {
    title:       "AI Tools",
    subtitle:    "Our homemade AI-powered tools for daily work",
    all:         "All",
    empty:       "No tools in this category yet.",
    comingSoon:  "Coming Soon",
    noPermission: "You don't have permission for this tool",
    hasAccess:   "You have access to this tool",
    beta:        "Beta",
    addedOn:     "Added to the hub",
    updatedOn:   "Last updated",
    teams:       "Teams with access",
    noTeams:     "No team has access yet",
    langLabel:   "עברית",
    langHref:    "/",
    dir:         "ltr" as const,
    htmlLang:    "en",
  },
  he: {
    title:       "כלי בינה מלאכותית",
    subtitle:    "כלים שפותחו על ידי הדקנט, למען הדקנט",
    all:         "הכל",
    empty:       "אין כלים בקטגוריה זו עדיין.",
    comingSoon:  "בקרוב",
    noPermission: "אין לך הרשאות לכלי זה",
    hasAccess:   "יש לך גישה לכלי זה",
    beta:        "בטא",
    addedOn:     "נוסף לאתר",
    updatedOn:   "עודכן לאחרונה",
    teams:       "צוותים עם גישה",
    noTeams:     "אף צוות עדיין לא קיבל גישה",
    langLabel:   "English",
    langHref:    "/en",
    dir:         "rtl" as const,
    htmlLang:    "he",
  },
} as const;

export const toolCopy: Record<
  string,
  { name: string; description: string }
> = {
  "video-curator": {
    name:        "ניתוח וידאו",
    description: "ניתוח קבצי וידאו ותמלול לקטעים וייצוא קליפים, כתוביות ומסמכי עריכה",
  },
  "course-builder": {
    name:        "פיתוח קורסים",
    description: "פיתוח ובניית מסמכי הטמעה דינאמיים. תצוגת הטמעה עבור צוות ההטמעה",
  },
  "mbz-explorer": {
    name:        "ניתוח קבצי MBZ",
    description: "ניתוח והצגת מבנה ותוכן של קורסי מודל באמצעות קבצי MBZ",
  },
  "tau-support": {
    name:        "תמיכה טכנית - קמפוס IL",
    description: "ריכוז השאלות הטכניות של התלמידים מכלל הקורסים של האוניברסיטה בקמפוס IL",
  },
  "virtual-support": {
    name:        "מאגר ידע - Virtual TAU",
    description: "צ׳אט-בוט המבוסס על מאגר הידע הארגוני לתמיכה טכנית",
  },
  "dictionary-tool": {
    name:        "מילון מונחים",
    description: "המרת קובץ אקסל (מושג, הגדרה) לקובץ XML לייבוא למילון מונחים במודל",
  },
  "video-transcriber": {
    name:        "מתמלל וידאו",
    description: "הורדה והתקנה של תוכנת מתמלל הוידאו משולחן העבודה דרך SharePoint",
  },
  "drupal-tool": {
    name:        "כלי עזר לדרופל",
    description: "בנק רכיבים נפוצים לשימוש חוזר, מחולל תמונות מעוצבות ומערכת QA אוטומטית לעמודים באתר",
  },
};

export function localizeTool(
  locale: Locale,
  tool: { id: string; name: string; description: string },
): { name: string; description: string } {
  if (locale === "en") return { name: tool.name, description: tool.description };
  const he = toolCopy[tool.id];
  return he ?? { name: tool.name, description: tool.description };
}
