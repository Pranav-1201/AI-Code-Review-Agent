import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";

interface CopyButtonProps {
  text: string;
  /** What is copied, for the button's name: "Copy badge". */
  label: string;
  /** Show the label. Without it the button is an icon with that name. */
  showLabel?: boolean;
}

export function CopyButton({ text, label, showLabel = false }: CopyButtonProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // No clipboard on plain HTTP, or the browser refused.
      toast.error("Your browser did not allow copying. Select the text and copy it.");
    }
  };

  const Icon = copied ? Check : Copy;
  return (
    <Button
      type="button" variant="outline" size="sm" onClick={copy}
      aria-label={showLabel ? undefined : label}
      className={showLabel ? "gap-2 print:hidden" : "h-7 w-7 shrink-0 p-0 print:hidden"}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {showLabel && label}
      <span role="status" className="sr-only">{copied ? "Copied" : ""}</span>
    </Button>
  );
}
