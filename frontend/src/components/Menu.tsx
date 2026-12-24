import { useEffect, useRef, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

/** The look of one entry, for a link or a button. */
export const menuItem =
  "flex min-h-10 w-full items-center gap-3 rounded-md px-3 text-left text-sm text-foreground hover:bg-secondary disabled:opacity-50 aria-[current]:font-semibold aria-checked:font-semibold";

interface MenuProps {
  /** The button's name, when what it shows is only an icon. */
  label?: string;
  button: ReactNode;
  buttonClassName: string;
  align?: "left" | "right";
  /** close() puts the focus back on the button, and returns it. */
  children: (close: () => HTMLButtonElement | undefined) => ReactNode;
}

/** A button that shows a small panel until the reader chooses or leaves. */
export function Menu({ label, button, buttonClassName, align = "left", children }: MenuProps) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const leave = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", leave);
    return () => document.removeEventListener("pointerdown", leave);
  }, [open]);

  const close = () => {
    setOpen(false);
    trigger.current?.focus();
    return trigger.current ?? undefined;
  };

  return (
    <div
      ref={box} className="relative print:hidden"
      onKeyDown={(e) => { if (open && e.key === "Escape") close(); }}
      onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
    >
      <button
        ref={trigger} type="button" aria-label={label} title={label} aria-expanded={open}
        onClick={() => setOpen(!open)} className={buttonClassName}
      >
        {button}
      </button>
      {open && (
        <div className={cn("absolute top-full z-20 mt-2 w-52 rounded-lg border border-border bg-card p-1 shadow-lg", align === "right" ? "right-0" : "left-0")}>
          {children(close)}
        </div>
      )}
    </div>
  );
}
