interface ShowMoreProps {
  shown: number;
  total: number;
  step: number;
  /** Plural noun: "findings". */
  what: string;
  onMore: () => void;
}

/** The end of a shortened list: how much is shown, and the next part. */
export function ShowMore({ shown, total, step, what, onMore }: ShowMoreProps) {
  if (shown >= total) return null;
  return (
    <div className="flex flex-wrap items-center gap-3 pt-2 text-sm text-muted-foreground print:hidden">
      <span>Showing {shown} of {total} {what}.</span>
      <button
        type="button" onClick={onMore}
        className="min-h-6 rounded-md border border-border px-3 py-1 text-foreground hover:bg-secondary/40"
      >
        Show {Math.min(step, total - shown)} more
      </button>
    </div>
  );
}
