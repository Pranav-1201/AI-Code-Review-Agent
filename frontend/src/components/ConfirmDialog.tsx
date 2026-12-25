import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";

interface ConfirmDialogProps {
  title: string;
  /** What will be gone. */
  children: ReactNode;
  /** The button that does it, for example "Delete". */
  action: string;
  /** The dialog closes when this succeeds and shows the reason when it fails. */
  onConfirm: () => Promise<void>;
  onClose: () => void;
}

/** Asks before something that cannot be undone. The browser keeps the focus in it. */
export function ConfirmDialog({ title, children, action, onConfirm, onClose }: ConfirmDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const textId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A layout effect, because close() gives the focus back only while the dialog
  // is still in the page.
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  // On the page itself: the top bar has colours of its own.
  return createPortal(
    <dialog
      ref={dialog} aria-labelledby={titleId} aria-describedby={textId}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-lg border border-border bg-card p-6 text-foreground shadow-lg backdrop:bg-black/50"
    >
      <h2 id={titleId} className="text-xl font-bold">{title}</h2>
      <div id={textId} className="mt-2 space-y-2 text-sm text-muted-foreground">{children}</div>
      {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}
      <div className="mt-6 flex justify-end gap-3">
        {/* First, so it has the focus: Enter must not delete anything. */}
        <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="destructive" onClick={confirm} disabled={busy}>{action}</Button>
      </div>
    </dialog>,
    document.body,
  );
}
