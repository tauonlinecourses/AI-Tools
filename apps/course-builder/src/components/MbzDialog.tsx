import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** Centered window used by the .mbz export steps. Escape and "ביטול" close it. */
export function MbzDialog({
  label,
  title,
  actionLabel,
  onAction,
  onClose,
  children,
}: {
  /** Read by screen readers. */
  label: string;
  title: string;
  actionLabel: string;
  onAction: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div
      dir="rtl"
      lang="he"
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/40 p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="flex max-h-[80vh] w-full max-w-lg flex-col gap-3 rounded-control border border-surface-200 bg-white p-4 shadow-lg"
      >
        <h2 className="text-lg font-semibold text-surface-900">{title}</h2>
        {children}
        <div className="flex justify-start gap-2">
          <button
            type="button"
            autoFocus
            onClick={onAction}
            className="rounded-control bg-[#0F6CBF] px-4 py-1.5 text-sm font-medium text-white hover:opacity-90"
          >
            {actionLabel}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-control border border-surface-200 px-4 py-1.5 text-sm font-medium text-surface-700 hover:bg-surface-50"
          >
            ביטול
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
