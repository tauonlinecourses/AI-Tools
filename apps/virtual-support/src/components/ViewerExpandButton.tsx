interface ViewerExpandButtonProps {
  expanded: boolean;
  onToggle: () => void;
}

/** Expand/collapse the document panel over the chat. */
export function ViewerExpandButton({
  expanded,
  onToggle,
}: ViewerExpandButtonProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-surface-500 hover:bg-surface-100 hover:text-surface-900"
      title={expanded ? "כיווץ" : "הרחבה"}
      aria-label={expanded ? "כיווץ לוח המסמך" : "הרחבת לוח המסמך"}
      aria-pressed={expanded}
    >
      {expanded ? (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-5 w-5"
          aria-hidden
        >
          <path d="M4 14h6v6" />
          <path d="M20 10h-6V4" />
          <path d="M14 10l7-7" />
          <path d="M3 21l7-7" />
        </svg>
      ) : (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="h-5 w-5"
          aria-hidden
        >
          <path d="M15 3h6v6" />
          <path d="M9 21H3v-6" />
          <path d="M21 3l-7 7" />
          <path d="M3 21l7-7" />
        </svg>
      )}
    </button>
  );
}
