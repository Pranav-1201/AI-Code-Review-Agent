import { ChevronDown } from "lucide-react";
import { useState, type ReactNode } from "react";

interface DisclosureProps {
  title: string;
  /** A few words at the end of the row, such as a count. */
  hint?: ReactNode;
  /** Open whatever the reader clicked, for paper. */
  forceOpen?: boolean;
  className?: string;
  children: ReactNode;
}

/** A row that opens. Details that are not the page's main point go in one. */
export function Disclosure({ title, hint, forceOpen = false, className = "", children }: DisclosureProps) {
  const [opened, setOpened] = useState(false);
  return (
    <details
      open={opened || forceOpen} onToggle={(e) => { if (!forceOpen) setOpened(e.currentTarget.open); }}
      className={`border-b border-border ${className}`}
    >
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-sm py-3 hover:text-link [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 flex-1 font-medium">{title}</span>
        {hint && <span className="text-right text-sm text-muted-foreground">{hint}</span>}
        <Chevron open={opened} />
      </summary>
      <div className="pb-8 pt-2">{children}</div>
    </details>
  );
}

export function Chevron({ open }: { open: boolean }) {
  return (
    <ChevronDown
      aria-hidden="true"
      className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform print:hidden ${open ? "rotate-180" : ""}`}
    />
  );
}
