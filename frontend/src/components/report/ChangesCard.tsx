import { SeverityBadge } from "@/components/SeverityBadge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toSeverity } from "@/lib/response-mapper";
import type { ChangedFinding, ScanChanges } from "@/lib/types";
import { plural } from "./views";

const REASONS: Record<string, string> = {
  analyzer: "The two scans used different versions of the analyzer, so a difference can come from it and not from the code.",
  files: "Files over the limit were left out of a scan, so a finding can appear or go without a change in the code.",
};

/** What changed since the previous scan of the same repository. */
export function ChangesCard({ changes }: { changes: ScanChanges }) {
  const { previous } = changes;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Since the previous scan</CardTitle>
        <p className="text-sm text-muted-foreground">
          Compared with commit <code title={previous.commit_sha}>{previous.commit_sha.slice(0, 7)}</code>
          {previous.health_score != null && `, which scored ${previous.health_score}`}.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {changes.unreliable.map((reason) => (
          <p key={reason} role="note" className="text-sm text-warning">{REASONS[reason]}</p>
        ))}
        <ChangeList title={plural(changes.new_count, "new finding")} total={changes.new_count} items={changes.new} />
        <ChangeList title={`${plural(changes.gone_count, "finding")} no longer reported`} total={changes.gone_count} items={changes.gone} />
      </CardContent>
    </Card>
  );
}

function ChangeList({ title, total, items }: { title: string; total: number; items: ChangedFinding[] }) {
  if (total === 0) return <p className="text-sm">{title}</p>;
  return (
    <details>
      <summary className="min-h-6 cursor-pointer text-sm font-medium">{title}</summary>
      <ul className="mt-2 max-h-96 space-y-2 overflow-y-auto">
        {items.map((item, i) => (
          <li key={i} className="flex items-start gap-3 text-sm">
            <SeverityBadge severity={toSeverity(item.severity ?? "")} />
            <div className="min-w-0">
              <p>{item.message}</p>
              <p className="break-all font-mono text-xs text-muted-foreground">
                {item.file}{item.line ? `:${item.line}` : ""}
              </p>
            </div>
          </li>
        ))}
      </ul>
      {total > items.length && (
        <p className="mt-2 text-xs text-muted-foreground">The first {items.length} of {total}, the worst first.</p>
      )}
    </details>
  );
}
