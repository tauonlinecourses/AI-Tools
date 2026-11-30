import { useState } from "react";
import { Badge, Button } from "@workspace/ui";
import {
  DEFAULT_CHECKLIST,
  SECTION_COLORS,
  SECTION_LABELS,
  SEVERITY_LABELS,
  checklistRules,
} from "../../qa/checklist";
import { checklistHtml, downloadChecklistDocx, printHtml } from "../../qa/export";
import type { SectionId } from "../../qa/types";

const SECTIONS: SectionId[] = ["text", "colors", "links", "structure", "spec"];
const HOW: Record<"auto" | "ai" | "manual", string> = { auto: "אוטומטי", ai: "AI", manual: "ידני" };

/** Read-only view of the QA checklist, with Word and PDF export for content editors. */
export function ChecklistView() {
  const rules = checklistRules(DEFAULT_CHECKLIST);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-surface-900">צ'קליסט QA לעמודי האתר</h3>
          <p className="text-xs text-surface-500">
            הכללים שהבדיקה משתמשת בהם. גרסה {DEFAULT_CHECKLIST.version}. אפשר להוריד ולשלוח לעורכי התוכן.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setError("");
              if (!printHtml(checklistHtml())) setError("הדפדפן חסם את החלון. אפשרו חלונות קופצים ונסו שוב.");
            }}
          >
            הורדת PDF
          </Button>
          <Button
            size="sm"
            variant="secondary"
            loading={busy}
            onClick={async () => {
              setError("");
              setBusy(true);
              try {
                await downloadChecklistDocx();
              } catch {
                setError("יצירת קובץ ה-Word נכשלה.");
              } finally {
                setBusy(false);
              }
            }}
          >
            הורדת Word
          </Button>
        </div>
      </div>
      {error && <p className="text-xs text-danger">{error}</p>}

      {SECTIONS.map((s) => (
        <section
          key={s}
          className="rounded-control border border-surface-200"
          style={{ borderColor: `${SECTION_COLORS[s].hex}55` }}
        >
          <header
            className="flex items-center gap-2 border-b px-3 py-2 text-sm font-semibold text-surface-900"
            style={{
              borderColor: `${SECTION_COLORS[s].hex}40`,
              backgroundColor: SECTION_COLORS[s].soft,
            }}
          >
            <span
              className="inline-block size-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: SECTION_COLORS[s].hex }}
              aria-hidden
            />
            {SECTION_LABELS[s]}
          </header>
          <ul className="divide-y divide-surface-100">
            {rules
              .filter((r) => r.section === s)
              .map((r) => (
                <li key={r.id} className="flex items-start gap-3 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-surface-900">{r.title}</p>
                    <p className="text-xs text-surface-600">{r.description}</p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Badge size="sm" variant={r.severity === "error" ? "danger" : r.severity === "warning" ? "warning" : "info"}>
                      {SEVERITY_LABELS[r.severity]}
                    </Badge>
                    <Badge size="sm">{HOW[r.automated]}</Badge>
                  </div>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
