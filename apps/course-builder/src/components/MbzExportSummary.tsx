import type { PreparedMbzExport } from "../lib/mbzExport";
import { MbzDialog } from "./MbzDialog";

function SummaryList({ title, items }: { title: string; items: string[] }) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-sm font-semibold text-surface-800">
        {title} ({items.length})
      </h3>
      <ul className="flex list-disc flex-col gap-1 ps-5 text-sm leading-snug text-surface-700">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </section>
  );
}

/** Shown before the .mbz is saved: what is in the file and which edits are not. */
export function MbzExportSummary({
  prepared,
  onClose,
}: {
  prepared: PreparedMbzExport;
  onClose: () => void;
}) {
  const { changes, warnings } = prepared;

  return (
    <MbzDialog
      label="סיכום לפני הורדת MBZ"
      title="קובץ ה-MBZ מוכן"
      actionLabel="הורדת הקובץ"
      onAction={() => {
        prepared.download();
        onClose();
      }}
      onClose={onClose}
    >
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto">
        {warnings.length > 0 && <SummaryList title="לא ייכלל בקובץ" items={warnings} />}
        {changes.length > 0 ? (
          <SummaryList title="שינויים שנכללים בקובץ" items={changes} />
        ) : (
          <p className="text-sm text-surface-700">אין בקובץ שינויים לעומת הקובץ המקורי.</p>
        )}
      </div>
      <p className="text-xs leading-snug text-surface-500">
        מומלץ לשחזר ב-Moodle לקורס חדש. מיזוג לקורס קיים מוסיף עותקים ולא מעדכן את הפעילויות הקיימות.
      </p>
    </MbzDialog>
  );
}
