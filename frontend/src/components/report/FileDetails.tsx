import { useState } from "react";
import ReactMarkdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";

import { CodeViewer } from "@/components/CodeViewer";
import { CopyButton } from "@/components/CopyButton";
import { ExplanationSourceBadge } from "@/components/ExplanationSourceBadge";
import { FindingCard } from "@/components/FindingCard";
import { ShowMore } from "@/components/ShowMore";
import { SuggestedEditsPane } from "@/components/SuggestedEditsPane";
import { WhatChangedPane } from "@/components/WhatChangedPane";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useFileCode } from "@/hooks/useFileCode";
import { fromFileIssue } from "@/lib/findings";
import { sourceUrl } from "@/lib/source-links";
import type { FileAnalysis, ScanReport } from "@/lib/types";
import { plural, scoreClass } from "./views";

const STEP = 10;
const paneClass = "max-h-[600px] overflow-auto rounded-lg border border-border/50 bg-background py-4";

export function FileDetails({ report, file }: { report: ScanReport; file: FileAnalysis }) {
  const [limit, setLimit] = useState(STEP);
  const url = sourceUrl(report.repoUrl, report.commitSha, file.path);
  const facts = [
    ["Worst function complexity", file.maxCyclomaticComplexity],
    ["Deepest loop nesting", file.maxNestingDepth],
    ["Branches", file.branches],
    ["Lines", file.linesOfCode],
    ["Documented", `${file.documentationCoverage}%`],
  ];

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex-row items-start justify-between gap-4 space-y-0">
          <CardTitle className="min-w-0 break-all font-mono text-sm">
            {url ? <a href={url} target="_blank" rel="noreferrer" className="underline underline-offset-2">{file.path}</a> : file.path}
          </CardTitle>
          <span className={`font-mono text-2xl font-bold ${scoreClass(file.score)}`}>{file.score}<span className="text-sm">/100</span></span>
        </CardHeader>
        <CardContent className="space-y-4">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {facts.map(([name, value]) => (
              <div key={name}>
                <dt className="text-xs text-muted-foreground">{name}</dt>
                <dd className="font-mono font-bold">{value}</dd>
              </div>
            ))}
          </dl>
          {file.explanation && (
            <div>
              <ExplanationSourceBadge source={file.explanationSource} />
              <div className="prose prose-sm mt-2 max-w-none text-foreground dark:prose-invert">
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
        </CardContent>
      </Card>

      {file.issues.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-lg">{plural(file.issues.length, "finding")}</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            {file.issues.slice(0, limit).map((issue, i) => (
              <FindingCard key={i} finding={{ ...fromFileIssue(issue, file, report), filePath: undefined, fileName: undefined }} />
            ))}
            <ShowMore shown={Math.min(limit, file.issues.length)} total={file.issues.length} step={STEP} what="findings" onMore={() => setLimit(limit + STEP)} />
          </CardContent>
        </Card>
      )}

      {report.example ? (
        <p className="text-sm text-muted-foreground">
          {url ? <a href={url} target="_blank" rel="noreferrer" className="underline underline-offset-2">Read the code on the repository's site.</a>
            : "Examples do not include the code."}
        </p>
      ) : <CodeCard scanId={report.id} file={file} />}
    </div>
  );
}

function CodeCard({ scanId, file }: { scanId: string; file: FileAnalysis }) {
  const { code, error, retry } = useFileCode(scanId, file);
  const hasEdits = (file.suggestedEditCount ?? file.refactorChanges?.length ?? 0) > 0 || !!file.patch;
  return (
    <Card>
      <CardHeader><CardTitle className="text-lg">Code</CardTitle></CardHeader>
      <CardContent className="min-w-0">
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
      </CardContent>
    </Card>
  );
}
