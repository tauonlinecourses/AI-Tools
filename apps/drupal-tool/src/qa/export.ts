/**
 * Report and checklist exports: a printable HTML page (Save as PDF from the
 * print dialog) and a Word document. `docx` loads only when needed.
 */

import { SECTION_LABELS, SEVERITY_LABELS, checklistRules, type QaChecklist, DEFAULT_CHECKLIST } from "./checklist";
import { scoreOf } from "./runQa";
import type { Finding, QaReport, SectionId } from "./types";

const SECTIONS: SectionId[] = ["text", "colors", "links", "structure", "spec"];
const AUTOMATED_LABEL = { auto: "בדיקה אוטומטית", ai: "בדיקת AI", manual: "בדיקה ידנית" } as const;

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" });
  } catch {
    return iso;
  }
}

export function counts(findings: Finding[]) {
  const active = findings.filter((f) => !f.lowConfidence);
  return {
    error: active.filter((f) => f.severity === "error").length,
    warning: active.filter((f) => f.severity === "warning").length,
    info: active.filter((f) => f.severity === "info").length,
    possible: findings.filter((f) => f.lowConfidence).length,
  };
}

const PRINT_CSS = `
  @page { size: A4; margin: 14mm; }
  * { box-sizing: border-box; }
  body { font-family: Arial, "Segoe UI", sans-serif; color: #000; direction: rtl; margin: 0; padding: 24px; font-size: 12px; line-height: 1.5; }
  h1 { font-size: 20px; margin: 0 0 4px; }
  h2 { font-size: 15px; margin: 22px 0 8px; border-bottom: 1px solid #ccc; padding-bottom: 4px; }
  .meta { color: #444; margin-bottom: 14px; }
  .meta a { color: #000; }
  .summary { display: flex; gap: 12px; margin: 12px 0; }
  .summary div { border: 1px solid #ccc; border-radius: 6px; padding: 8px 12px; min-width: 90px; }
  .summary b { display: block; font-size: 18px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #ddd; padding: 6px 8px; text-align: right; vertical-align: top; }
  th { background: #f3f3f3; }
  .sev-error { color: #b91c1c; font-weight: bold; }
  .sev-warning { color: #92400e; font-weight: bold; }
  .sev-info { color: #1e40af; }
  .ev { font-family: Consolas, monospace; font-size: 11px; word-break: break-all; }
  .note { background: #fff7ed; border: 1px solid #fed7aa; padding: 6px 10px; border-radius: 6px; margin: 4px 0; }
  .none { color: #166534; }
  @media print { .noprint { display: none; } body { padding: 0; } }
`;

function findingsTable(list: Finding[]): string {
  if (list.length === 0) return `<p class="none">לא נמצאו בעיות.</p>`;
  return `<table><thead><tr><th style="width:70px">חומרה</th><th>בעיה</th><th>היכן / מה</th><th>מה לתקן</th></tr></thead><tbody>${list
    .map(
      (f) =>
        `<tr><td class="sev-${f.severity}">${f.lowConfidence ? "ייתכן" : SEVERITY_LABELS[f.severity]}</td><td>${esc(f.title)}${
          f.detail ? `<br><small>${esc(f.detail)}</small>` : ""
        }</td><td class="ev">${esc(f.evidence ?? "")}</td><td>${esc(f.suggestion ?? "")}</td></tr>`,
    )
    .join("")}</tbody></table>`;
}

export function reportHtml(report: QaReport, findings: Finding[] = report.findings): string {
  const c = counts(findings);
  const sections = SECTIONS.filter((s) => s !== "spec" || report.specFileName)
    .map((s) => `<h2>${SECTION_LABELS[s]}</h2>${findingsTable(findings.filter((f) => f.section === s))}`)
    .join("");
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>דוח QA: ${esc(report.pageTitle)}</title><style>${PRINT_CSS}</style></head><body>
<h1>דוח QA לעמוד: ${esc(report.pageTitle || report.finalUrl)}</h1>
<div class="meta">כתובת: <a href="${esc(report.finalUrl)}">${esc(report.finalUrl)}</a><br>נבדק: ${esc(formatDate(report.checkedAt))} · גרסת צ'קליסט ${esc(report.checklistVersion)}${
    report.specFileName ? `<br>מסמך הנחיות: ${esc(report.specFileName)}` : ""
  }</div>
<div class="summary"><div><b>${scoreOf(findings)}</b>ציון</div><div><b>${c.error}</b>שגיאות</div><div><b>${c.warning}</b>אזהרות</div><div><b>${c.info}</b>הערות</div>${
    c.possible ? `<div><b>${c.possible}</b>ייתכן</div>` : ""
  }</div>
${report.notes.map((n) => `<div class="note">${esc(n)}</div>`).join("")}
${sections}
</body></html>`;
}

export function checklistHtml(checklist: QaChecklist = DEFAULT_CHECKLIST): string {
  const rules = checklistRules(checklist);
  const body = SECTIONS.map((s) => {
    const list = rules.filter((r) => r.section === s);
    if (list.length === 0) return "";
    return `<h2>${SECTION_LABELS[s]}</h2><table><thead><tr><th style="width:28px">✓</th><th>כלל</th><th>פירוט</th><th style="width:90px">חומרה</th><th style="width:100px">איך נבדק</th></tr></thead><tbody>${list
      .map(
        (r) =>
          `<tr><td>☐</td><td><b>${esc(r.title)}</b></td><td>${esc(r.description)}</td><td class="sev-${r.severity}">${SEVERITY_LABELS[r.severity]}</td><td>${AUTOMATED_LABEL[r.automated]}</td></tr>`,
      )
      .join("")}</tbody></table>`;
  }).join("");
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>צ'קליסט QA לעמודי האתר</title><style>${PRINT_CSS}</style></head><body>
<h1>צ'קליסט QA לעמודי אתר הלמידה החדשנית</h1>
<div class="meta">גרסה ${esc(checklist.version)} · הכלי "כלי עזר לדרופל" בודק את הכללים האלה אוטומטית. אפשר להשתמש ברשימה גם לבדיקה ידנית לפני פרסום.</div>
${body}
</body></html>`;
}

/** Opens a printable copy (Save as PDF from the print dialog). */
export function printHtml(html: string): boolean {
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.open();
  w.document.write(html.replace("</body>", `<script>window.onload=function(){setTimeout(function(){window.print()},300)}</script></body>`));
  w.document.close();
  return true;
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function safeFileName(s: string): string {
  return s.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "page";
}

type Docx = typeof import("docx");

function rtlParagraph(d: Docx, text: string, opts: { bold?: boolean; size?: number; heading?: "1" | "2"; color?: string } = {}) {
  return new d.Paragraph({
    bidirectional: true,
    alignment: d.AlignmentType.RIGHT,
    heading: opts.heading === "1" ? d.HeadingLevel.HEADING_1 : opts.heading === "2" ? d.HeadingLevel.HEADING_2 : undefined,
    spacing: { after: 80 },
    children: [new d.TextRun({ text, bold: opts.bold, size: opts.size, color: opts.color, rightToLeft: true, font: "Arial" })],
  });
}

function rtlTable(d: Docx, header: string[], rows: string[][], widths: number[]) {
  const cell = (text: string, bold = false, shade = false) =>
    new d.TableCell({
      width: { size: 0, type: d.WidthType.AUTO },
      shading: shade ? { fill: "F3F3F3", type: d.ShadingType.CLEAR, color: "auto" } : undefined,
      children: text.split("\n").map((t) => rtlParagraph(d, t, { bold, size: 18 })),
    });
  return new d.Table({
    visuallyRightToLeft: true,
    width: { size: 100, type: d.WidthType.PERCENTAGE },
    columnWidths: widths,
    rows: [
      new d.TableRow({ tableHeader: true, children: header.map((h) => cell(h, true, true)) }),
      ...rows.map((r) => new d.TableRow({ children: r.map((t) => cell(t)) })),
    ],
  });
}

export async function downloadReportDocx(report: QaReport, findings: Finding[] = report.findings): Promise<void> {
  const d = await import("docx");
  const c = counts(findings);
  const children: (InstanceType<Docx["Paragraph"]> | InstanceType<Docx["Table"]>)[] = [
    rtlParagraph(d, `דוח QA לעמוד: ${report.pageTitle || report.finalUrl}`, { heading: "1", bold: true, size: 32 }),
    rtlParagraph(d, `כתובת: ${report.finalUrl}`),
    rtlParagraph(d, `נבדק: ${formatDate(report.checkedAt)} · גרסת צ'קליסט ${report.checklistVersion}`),
    ...(report.specFileName ? [rtlParagraph(d, `מסמך הנחיות: ${report.specFileName}`)] : []),
    rtlParagraph(d, `ציון ${scoreOf(findings)} · ${c.error} שגיאות · ${c.warning} אזהרות · ${c.info} הערות${c.possible ? ` · ${c.possible} ייתכן` : ""}`, { bold: true }),
    ...report.notes.map((n) => rtlParagraph(d, n, { color: "9A3412" })),
  ];
  for (const s of SECTIONS) {
    if (s === "spec" && !report.specFileName) continue;
    const list = findings.filter((f) => f.section === s);
    children.push(rtlParagraph(d, SECTION_LABELS[s], { heading: "2", bold: true, size: 26 }));
    if (list.length === 0) {
      children.push(rtlParagraph(d, "לא נמצאו בעיות.", { color: "166534" }));
      continue;
    }
    children.push(
      rtlTable(
        d,
        ["חומרה", "בעיה", "היכן / מה", "מה לתקן"],
        list.map((f) => [
          f.lowConfidence ? "ייתכן" : SEVERITY_LABELS[f.severity],
          f.detail ? `${f.title}\n${f.detail}` : f.title,
          f.evidence ?? "",
          f.suggestion ?? "",
        ]),
        [1200, 3000, 3000, 2400],
      ),
    );
  }
  const doc = new d.Document({ sections: [{ properties: {}, children }] });
  download(await d.Packer.toBlob(doc), `QA - ${safeFileName(report.pageTitle || "page")}.docx`);
}

export async function downloadChecklistDocx(checklist: QaChecklist = DEFAULT_CHECKLIST): Promise<void> {
  const d = await import("docx");
  const rules = checklistRules(checklist);
  const children: (InstanceType<Docx["Paragraph"]> | InstanceType<Docx["Table"]>)[] = [
    rtlParagraph(d, "צ'קליסט QA לעמודי אתר הלמידה החדשנית", { heading: "1", bold: true, size: 32 }),
    rtlParagraph(d, `גרסה ${checklist.version}. הכלי "כלי עזר לדרופל" בודק את הכללים האלה אוטומטית. אפשר להשתמש ברשימה גם לבדיקה ידנית לפני פרסום.`),
  ];
  for (const s of SECTIONS) {
    const list = rules.filter((r) => r.section === s);
    if (list.length === 0) continue;
    children.push(rtlParagraph(d, SECTION_LABELS[s], { heading: "2", bold: true, size: 26 }));
    children.push(
      rtlTable(
        d,
        ["✓", "כלל", "פירוט", "חומרה", "איך נבדק"],
        list.map((r) => ["☐", r.title, r.description, SEVERITY_LABELS[r.severity], AUTOMATED_LABEL[r.automated]]),
        [500, 2400, 4200, 1100, 1400],
      ),
    );
  }
  const doc = new d.Document({ sections: [{ properties: {}, children }] });
  download(await d.Packer.toBlob(doc), "QA checklist - Innovative Learning.docx");
}
