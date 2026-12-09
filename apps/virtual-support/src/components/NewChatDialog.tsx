import { useEffect } from "react";
import { Button } from "@workspace/ui";

interface NewChatDialogProps {
  onConfirm: () => void;
  onClose: () => void;
}

/**
 * Asks before clearing the chat. Same look as the other dialogs (ExportDialog).
 * Focus starts on "cancel", so Enter does not clear the chat by accident.
 */
export function NewChatDialog({ onConfirm, onClose }: NewChatDialogProps) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="new-chat-title"
        aria-describedby="new-chat-desc"
        className="w-full max-w-sm rounded-[1.5rem] bg-white p-6 text-center shadow-xl ring-1 ring-black/5"
      >
        <div className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-surface-100 text-surface-700">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-5 w-5"
            aria-hidden
          >
            <path d="M12 5v14" />
            <path d="M5 12h14" />
          </svg>
        </div>
        <h2 id="new-chat-title" className="text-base font-semibold text-surface-900">
          לפתוח צ׳אט חדש?
        </h2>
        <p id="new-chat-desc" className="mt-2 text-sm leading-relaxed text-surface-600">
          הצ׳אט הנוכחי יימחק ולא ניתן יהיה לשחזר אותו.
        </p>
        <div className="mt-6 flex justify-center gap-2">
          <Button autoFocus variant="ghost" onClick={onClose}>
            ביטול
          </Button>
          <Button onClick={onConfirm}>פתיחת צ׳אט חדש</Button>
        </div>
      </div>
    </div>
  );
}
