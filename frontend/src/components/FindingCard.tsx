import { useState } from "react";
import { ChevronDown } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { CopyButton } from "@/components/CopyButton";
import { SeverityBadge } from "@/components/SeverityBadge";
import { TrustBoundaryBadge } from "@/components/TrustBoundaryBadge";
import type { FindingView } from "@/lib/findings";
import { cn } from "@/lib/utils";

/** "41:     x = 1" as it is in the file. */
const withoutLineNumbers = (snippet: string) => snippet.replace(/^\s*\d+: ?/gm, "");

interface FindingCardProps {
  finding: FindingView;
  /** Show the explanation whatever the reader clicked, for paper. */
  forceOpen?: boolean;
  className?: string;
}

/**
 * One finding, explained the same way everywhere.
 *
 * Collapsed by default (J2/F9): a real report carries hundreds of findings and
 * rendering every explanation at once produced a wall nobody read. What stays
 * visible while closed is what you triage on — severity, what it is, which
 * file and line, trust boundary, confidence. The explanation is one click away.
 *
 * A finding with nothing to expand renders no control at all, so the list never
 * offers a button that does nothing.
 *
 * Absent fields render nothing. Numeric fields are tested against `undefined`
 * rather than truthiness, so a confidence of 0 still shows.
 */
export function FindingCard({ finding, forceOpen = false, className }: FindingCardProps) {
  const [opened, setOpen] = useState(false);
  const open = opened || forceOpen;

  const hasDetail = Boolean(
    finding.detail || finding.whyItMatters || finding.howToFix || finding.snippet
  );

  const path = finding.filePath ?? finding.fileName;
  const place = finding.line === undefined ? path
    : path ? `${path}:${finding.line}` : `Line ${finding.line}`;

  const badges = (
    <div className="flex gap-2 mt-2 flex-wrap">
      {place && (
        // The whole path: a repository has many files named __init__.py.
        <Badge variant="outline" className="text-[10px] font-mono break-all">
          {finding.sourceUrl ? (
            <a href={finding.sourceUrl} target="_blank" rel="noreferrer" className="underline underline-offset-2">{place}</a>
          ) : place}
        </Badge>
      )}
      {finding.category && (
        <Badge variant="outline" className="text-[10px]">{finding.category}</Badge>
      )}
      {finding.inTests && <Badge variant="outline" className="text-[10px]">test file</Badge>}
      <TrustBoundaryBadge trustBoundary={finding.trustBoundary} />
      {finding.confidence !== undefined && (
        <Badge variant="outline" className="text-[10px] border-primary/20 text-primary/80">
          {(finding.confidence * 100).toFixed(0)}% Match
        </Badge>
      )}
    </div>
  );

  const body = (
    <>
      {finding.detail && (
        <p className="text-sm text-muted-foreground mt-1">{finding.detail}</p>
      )}

      {finding.whyItMatters && (
        <p className="text-xs text-muted-foreground mt-1.5">
          <span className="font-medium text-foreground/80">Context:</span> {finding.whyItMatters}
        </p>
      )}

      {finding.snippet && (
        <div className="mt-2 flex items-start gap-2">
          <pre tabIndex={0} className="min-w-0 flex-1 p-3 rounded-lg bg-background/60 border border-border overflow-x-auto text-xs font-mono leading-relaxed">
            <code>{finding.snippet}</code>
          </pre>
          <CopyButton text={withoutLineNumbers(finding.snippet)} label="Copy the code" />
        </div>
      )}

      {finding.howToFix && (
        <div className="mt-2 p-3 rounded-lg bg-primary/5 border border-primary/20">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs text-muted-foreground mb-1">How to fix</p>
              <p className="text-sm text-primary">{finding.howToFix}</p>
            </div>
            <CopyButton text={finding.howToFix} label="Copy the fix" />
          </div>
        </div>
      )}
    </>
  );

  if (!hasDetail) {
    return (
      <div className={cn("flex items-start gap-3 p-3 rounded-lg bg-secondary/20", className)}>
        <SeverityBadge severity={finding.severity} />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold">{finding.title}</p>
          {badges}
        </div>
      </div>
    );
  }

  return (
    <div className={cn("flex items-start gap-3 p-3 rounded-lg bg-secondary/20", className)}>
      <SeverityBadge severity={finding.severity} />

      <div className="flex-1 min-w-0">
        <Collapsible open={open} onOpenChange={setOpen}>
          <CollapsibleTrigger asChild>
            <button
              type="button"
              className="flex min-h-6 w-full items-start gap-2 text-left rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              <span className="text-sm font-semibold flex-1">{finding.title}</span>
              <ChevronDown
                aria-hidden="true"
                className={cn(
                  "w-4 h-4 shrink-0 mt-0.5 text-muted-foreground transition-transform",
                  open && "rotate-180"
                )}
              />
            </button>
          </CollapsibleTrigger>

          <CollapsibleContent>{body}</CollapsibleContent>
        </Collapsible>

        {badges}
      </div>
    </div>
  );
}
