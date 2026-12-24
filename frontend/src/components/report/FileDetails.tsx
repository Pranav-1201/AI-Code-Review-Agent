import { useState } from "react";
import ReactMarkdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";

import { CodeViewer } from "@/components/CodeViewer";
import { CopyButton } from "@/components/CopyButton";
import { Disclosure } from "@/components/Disclosure";
import { ExplanationSourceBadge } from "@/components/ExplanationSourceBadge";
import { ShowMore } from "@/components/ShowMore";
import { SuggestedEditsPane } from "@/components/SuggestedEditsPane";
import { WhatChangedPane } from "@/components/WhatChangedPane";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useFileCode } from "@/hooks/useFileCode";
import { groupFindings } from "@/lib/finding-groups";
import { fromFileIssue } from "@/lib/findings";
import { sourceUrl } from "@/lib/source-links";
import type { FileAnalysis, ScanReport } from "@/lib/types";
import { FindingRow } from "./FindingRow";
import { plural, scoreClass } from "./views";

const STEP = 5;
const paneClass = "max-h-[600px] overflow-auto rounded-lg border border-border/50 bg-background py-4";

export function FileDetails({ report, file }: { report: ScanReport; file: FileAnalysis }) {
  const [limit, setLimit] = useState(STEP);
  const url = sourceUrl(report.repoUrl, report.commitSha, file.path);
  const groups = groupFindings(file.issues.map((issue) =>
    ({ ...fromFileIssue(issue, file, report), filePath: undefined, fileName: undefined })));
  const facts = [
    ["Worst function complexity", file.maxCyclomaticComplexity],
    ["Lines", file.linesOfCode],
    ["Documented", `${file.documentationCoverage}%`],
  ];

  return (
    <div className="space-y-8">
      <div className="flex items-start justify-between gap-4">
        <h2 className="min-w-0 break-all font-mono text-lg font-semibold">{file.path}</h2>
        <span className={`font-mono text-2xl font-bold ${scoreClass(file.score)}`}>{file.score}<span className="text-sm">/100</span></span>
      </div>

      <div className="space-y-3">
        <h3 className="text-lg font-semibold">{file.issues.length > 0 ? plural(file.issues.length, "finding") : "No findings in this file"}</h3>
        {file.issues.length > 0 && (
          <ul className="divide-y divide-border border-y border-border">
            {groups.slice(0, limit).map((group) => <li key={group.key}><FindingRow group={group} inFile /></li>)}
          </ul>
        )}
        <ShowMore shown={Math.min(limit, groups.length)} total={groups.length} step={STEP * 2} what="kinds" onMore={() => setLimit(limit + STEP * 2)} />
      </div>

      <div className="border-t border-border">
        <Disclosure title="About this file" hint={plural(file.linesOfCode, "line")}>
          <div className="space-y-6">
            <dl className="flex flex-wrap gap-x-10 gap-y-4">
              {facts.map(([name, value]) => (
                <div key={name}>
                  <dt className="text-sm text-muted-foreground">{name}</dt>
                  <dd className="font-mono font-bold">{value}</dd>
                </div>
              ))}
            </dl>
            {file.explanation && (
              <div>
                <ExplanationSourceBadge source={file.explanationSource} />
                <div className="mt-2 text-sm leading-relaxed [&_code]:text-xs [&_h3]:mt-3 [&_h3]:font-semibold [&_p]:mt-3 [&_ul]:list-disc [&_ul]:pl-5">
                  <ReactMarkdown rehypePlugins={[rehypeSanitize]}>{file.explanation}</ReactMarkdown>
                </div>
              </div>
            )}
            {file.suggestions.length > 0 && (
              <div>
                <h4 className="text-sm font-semibold">Suggestions</h4>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-sm">
                  {file.suggestions.map((s, i) => <li key={i}>{s}</li>)}
                </ul>
              </div>
            )}
          </div>
        </Disclosure>
        {!report.example && (
          <Disclosure title="Code and suggested edits">
            <Code scanId={report.id} file={file} />
          </Disclosure>
        )}
      </div>

      {url ? <a href={url} target="_blank" rel="noreferrer" className="inline-block text-sm text-link underline underline-offset-2">Open this file on {new URL(url).hostname}</a>
        : report.example && <p className="text-sm text-muted-foreground">Examples do not include the code.</p>}
    </div>
  );
}

function Code({ scanId, file }: { scanId: string; file: FileAnalysis }) {
  const { code, error, retry } = useFileCode(scanId, file);
  const hasEdits = (file.suggestedEditCount ?? file.refactorChanges?.length ?? 0) > 0 || !!file.patch;
  return (
    <div className="min-w-0">
        {error ? (
          <div role="alert" className="flex items-center gap-3 text-sm text-muted-foreground">
            <span>The code for this file could not be loaded. {error}</span>
            <Button variant="outline" size="sm" onClick={retry}>Try again</Button>
          </div>
        ) : !code ? (
          <p role="status" className="text-sm text-muted-foreground">Loading code...</p>
        ) : (
          <Tabs defaultValue="original">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <TabsList className="bg-secondary/30">
                <TabsTrigger value="original">Original</TabsTrigger>
                <TabsTrigger value="suggested">Suggested edits</TabsTrigger>
                {hasEdits && <TabsTrigger value="changed">What changed</TabsTrigger>}
              </TabsList>
              {hasEdits && <CopyButton text={code.patch || code.improved_code} label="Copy the suggested edits" showLabel />}
            </div>
            <TabsContent value="original" className="min-w-0">
              <div className={paneClass} tabIndex={0} role="region" aria-label="Original code"><CodeViewer code={code.original_code} /></div>
            </TabsContent>
            <TabsContent value="suggested" className="min-w-0">
              <SuggestedEditsPane
                improvedCode={code.improved_code} originalCode={code.original_code}
                changes={code.refactorChanges ?? []} language={file.language}
              />
            </TabsContent>
            {hasEdits && (
              <TabsContent value="changed" className="min-w-0">
                <WhatChangedPane changes={code.refactorChanges ?? []} patch={code.patch} />
              </TabsContent>
            )}
          </Tabs>
        )}
    </div>
  );
}
