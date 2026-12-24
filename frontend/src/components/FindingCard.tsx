import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { CopyButton } from "@/components/CopyButton";
import { Chevron } from "@/components/Disclosure";
import { SeverityBadge } from "@/components/SeverityBadge";
import { TrustBoundaryBadge } from "@/components/TrustBoundaryBadge";
import { shortTitle, type FindingView } from "@/lib/findings";

/** "41:     x = 1" as it is in the file. */
const withoutLineNumbers = (snippet: string) => snippet.replace(/^\s*\d+: ?/gm, "");

interface FindingCardProps {
  finding: FindingView;
  /** Show the explanation whatever the reader clicked, for paper. */
  forceOpen?: boolean;
  /** One of many places of a finding that is named above: show the place only. */
  asPlace?: boolean;
}

/**
 * One finding, explained the same way everywhere.
 *
 * Closed, it says how bad, what, and where. Everything else is one click away:
 * the whole message, the labels, the reason, the code, the fix and the link.
 *
 * A finding with nothing to expand has no control, so the list never offers a
 * button that does nothing. Absent fields render nothing. Numbers are tested
 * against `undefined`, so a confidence of 0 still shows.
 */
export function FindingCard({ finding, forceOpen = false, asPlace = false }: FindingCardProps) {
  const [opened, setOpen] = useState(false);
  const open = opened || forceOpen;

  const path = finding.filePath ?? finding.fileName;
  const place = finding.line === undefined ? path
    : path ? `${path}:${finding.line}` : `Line ${finding.line}`;
  const short = shortTitle(finding.title);
  const placeOnly = asPlace && place !== undefined;
  const wholeMessage = placeOnly || short !== finding.title.replace(/\.$/, "");

  const hasLabels = Boolean(finding.category || finding.inTests || finding.trustBoundary) || finding.confidence !== undefined;
  const hasDetail = wholeMessage || hasLabels || Boolean(
    finding.detail || finding.whyItMatters || finding.howToFix || finding.snippet || finding.sourceUrl);

  const heading = (
    <span className="min-w-0 flex-1">
      <span className={placeOnly ? "block break-all font-mono text-sm" : "block font-medium"}>{placeOnly ? place : short}</span>
      {!placeOnly && place && (
        // The whole path: a repository has many files named __init__.py.
        <span className="mt-1 block break-all font-mono text-xs text-muted-foreground">{place}</span>
      )}
    </span>
  );

  return (
    <div className={`flex flex-col gap-2 sm:flex-row sm:gap-4 ${placeOnly ? "py-2" : "py-4"}`}>
      {!placeOnly && <SeverityBadge severity={finding.severity} className="self-start" />}
      {!hasDetail ? heading : (
        <Collapsible open={open} onOpenChange={setOpen} className="min-w-0 flex-1">
          <CollapsibleTrigger asChild>
            <button
              type="button"
              className="flex min-h-6 w-full items-start gap-3 rounded-sm text-left hover:text-link focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              {heading}
              <Chevron open={open} />
            </button>
          </CollapsibleTrigger>
          <CollapsibleContent className="space-y-4 pb-2 pt-4 text-sm">
            {wholeMessage && <p>{finding.title}</p>}
            {finding.detail && <p className="text-muted-foreground">{finding.detail}</p>}
            {finding.snippet && (
              <div className="flex items-start gap-2">
                <pre tabIndex={0} className="min-w-0 flex-1 overflow-x-auto rounded-lg border border-border bg-background/60 p-3 font-mono text-xs leading-relaxed">
                  <code>{finding.snippet}</code>
                </pre>
                <CopyButton text={withoutLineNumbers(finding.snippet)} label="Copy the code" />
              </div>
            )}
            <Advice whyItMatters={finding.whyItMatters} howToFix={finding.howToFix} />
            {hasLabels && (
              <div className="flex flex-wrap gap-2">
                {finding.category && <Badge variant="outline">{finding.category}</Badge>}
                {finding.inTests && <Badge variant="outline">test file</Badge>}
                <TrustBoundaryBadge trustBoundary={finding.trustBoundary} className="text-xs" />
                {finding.confidence !== undefined && (
                  <Badge variant="outline">{(finding.confidence * 100).toFixed(0)}% confidence</Badge>
                )}
              </div>
            )}
            {finding.sourceUrl && (
              <a href={finding.sourceUrl} target="_blank" rel="noreferrer" className="inline-block text-link underline underline-offset-2">
                Open this line on {new URL(finding.sourceUrl).hostname}
              </a>
            )}
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  );
}

/** Why a finding matters and what to do about it. */
export function Advice({ whyItMatters, howToFix }: Pick<FindingView, "whyItMatters" | "howToFix">) {
  return (
    <>
      {whyItMatters && (
        <p className="text-sm text-muted-foreground">
          <span className="font-medium text-foreground">Context:</span> {whyItMatters}
        </p>
      )}
      {howToFix && (
        <div className="flex items-start justify-between gap-2 rounded-lg bg-secondary p-4 text-sm">
          <div className="min-w-0">
            <p className="mb-1 font-medium">How to fix</p>
            <p>{howToFix}</p>
          </div>
          <CopyButton text={howToFix} label="Copy the fix" />
        </div>
      )}
    </>
  );
}
