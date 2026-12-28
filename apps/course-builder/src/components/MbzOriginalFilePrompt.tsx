import { pickOriginalMbzFile } from "../lib/mbzExport";
import { MbzDialog } from "./MbzDialog";

/** Explains why the export needs the imported file, then opens the file picker. */
export function MbzOriginalFilePrompt({
  filename,
  onPicked,
  onClose,
}: {
  filename: string;
  onPicked: (file: File) => void;
  onClose: () => void;
}) {
  async function choose() {
    const file = await pickOriginalMbzFile(filename);
    // Cancelling the picker leaves this window open to try again
    if (file) onPicked(file);
  }

  return (
    <MbzDialog
      label="בחירת קובץ ה-MBZ המקורי"
      title="בחרו את קובץ ה-MBZ המקורי"
      actionLabel="בחירת הקובץ המקורי"
      onAction={choose}
      onClose={onClose}
    >
      <p className="text-sm leading-snug text-surface-700">
        הקובץ המעודכן נבנה מהקובץ שייבאתם מ-Moodle, והוא לא נשמר במערכת. בחרו אותו שוב, ואז תוכלו
        להוריד קובץ חדש עם השינויים. הקובץ המקורי לא ישתנה.
      </p>
      <p className="text-sm text-surface-700">
        שם הקובץ:{" "}
        <bdi dir="ltr" className="break-all font-medium text-surface-900">
          {filename}
        </bdi>
      </p>
    </MbzDialog>
  );
}
