import { useScan } from "@/context/ScanContext";
import { EmptyState } from "@/components/EmptyState";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Brain, Lightbulb, FileCode } from "lucide-react";
import ReactMarkdown from "react-markdown";
import rehypeSanitize from "rehype-sanitize";
import { ExplanationSourceBadge } from "@/components/ExplanationSourceBadge";

export default function AISuggestions() {
  const { currentReport } = useScan();

  if (!currentReport) {
    return (
      <EmptyState icon={Brain} title="Run a scan to see AI suggestions" />
    );
  }

  const filesWithSuggestions = currentReport.files.filter((f) => f.suggestions.length > 0 || f.explanation);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">AI Suggestions</h1>
        {/* Not "AI-generated": every explanation below carries a badge saying whether
            rules or the LLM layer wrote it, and the LLM layer is off by default, so
            the page usually shows rule-based prose. Claiming otherwise here would
            contradict the badges directly underneath it (CONSTRAINTS 18). */}
        <p className="text-muted-foreground mt-1">Explanations and suggestions per file, each labelled with its source</p>
      </div>

      {filesWithSuggestions.length === 0 && (
        <p className="text-sm text-muted-foreground">Nothing to suggest. No file in this scan had a finding.</p>
      )}

      <div className="space-y-4">
        {filesWithSuggestions.map((file) => (
          <Card key={file.path} className="bg-card border-border/50">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 font-mono text-base">
                <FileCode className="w-5 h-5 text-primary" />
                {file.path}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {file.explanation && (
                <div className="p-4 rounded-lg bg-accent/5 border border-accent/20">
                  <div className="flex items-center gap-2 mb-2">
                    <Brain className="w-4 h-4 text-accent" />
                    <span className="text-sm font-semibold text-accent">AI Analysis</span>
                    <ExplanationSourceBadge source={file.explanationSource} />
                  </div>
                  <div className="prose prose-sm prose-invert max-w-none text-sm text-foreground/80 prose-p:leading-relaxed">
                    <ReactMarkdown rehypePlugins={[rehypeSanitize]}>{file.explanation}</ReactMarkdown>
                  </div>
                </div>
              )}

              {file.suggestions.length > 0 && (
                <div className="space-y-2">
                  <p className="text-sm font-semibold flex items-center gap-2">
                    <Lightbulb className="w-4 h-4 text-warning" />
                    Suggestions
                  </p>
                  {file.suggestions.map((s, i) => (
                    <div key={i} className="flex items-start gap-3 p-3 rounded-lg bg-secondary/20">
                      <span className="text-primary font-mono text-sm font-bold">{i + 1}.</span>
                      <p className="text-sm">{s}</p>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
