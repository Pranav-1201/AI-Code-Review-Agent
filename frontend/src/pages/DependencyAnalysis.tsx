import { useScan } from "@/context/ScanContext";
import { EmptyState } from "@/components/EmptyState";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SeverityBadge } from "@/components/SeverityBadge";
import { Badge } from "@/components/ui/badge";
import { dependencyState } from "@/lib/dependencies";
import { GitBranch, AlertTriangle, CheckCircle, HelpCircle } from "lucide-react";

export default function DependencyAnalysis() {
  const { currentReport } = useScan();

  if (!currentReport) {
    return (
      <EmptyState icon={GitBranch} title="Run a scan to see dependency analysis" />
    );
  }

  const { dependencies } = currentReport;
  const inState = (state: ReturnType<typeof dependencyState>) =>
    dependencies.filter((d) => dependencyState(d) === state).length;
  const vulnerable = dependencies.filter((d) => d.vulnerabilities.length > 0);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Dependency Analysis</h1>
        <p className="text-muted-foreground mt-1">{dependencies.length} packages analyzed</p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <Card className="bg-card border-border/50">
          <CardContent className="pt-6 text-center">
            <p className="text-3xl font-bold font-mono">{inState("outdated")}</p>
            <p className="text-xs text-muted-foreground mt-1">Outdated</p>
          </CardContent>
        </Card>
        <Card className="bg-card border-destructive/30">
          <CardContent className="pt-6 text-center">
            <p className="text-3xl font-bold font-mono text-destructive">{vulnerable.length}</p>
            <p className="text-xs text-muted-foreground mt-1">Vulnerable</p>
          </CardContent>
        </Card>
        <Card className="bg-card border-primary/30">
          <CardContent className="pt-6 text-center">
            <p className="text-3xl font-bold font-mono text-primary">{inState("current")}</p>
            <p className="text-xs text-muted-foreground mt-1">Up to Date</p>
          </CardContent>
        </Card>
        <Card className="bg-card border-border/50">
          <CardContent className="pt-6 text-center">
            <p className="text-3xl font-bold font-mono text-muted-foreground">{inState("unknown")}</p>
            <p className="text-xs text-muted-foreground mt-1">Not Compared</p>
          </CardContent>
        </Card>
      </div>

      <div className="space-y-3">
        {dependencies.map((dep) => (
          <Card key={dep.name} className={`bg-card ${dep.vulnerabilities.length > 0 ? "border-destructive/30" : "border-border/50"}`}>
            <CardContent className="pt-6">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  {/*
                    Phase H / S5: a green tick is a CLAIM that this dependency
                    was checked and is clean. It may only be shown when the
                    lookup actually ran. An empty vulnerability list from an
                    unreachable OSV, or from a version that was never resolved,
                    gets the neutral "unknown" mark instead.
                  */}
                  {dep.vulnerabilities.length > 0 ? (
                    <AlertTriangle className="w-5 h-5 text-destructive" />
                  ) : dep.vulnLookup === "checked" ? (
                    <CheckCircle className="w-5 h-5 text-primary" />
                  ) : (
                    <HelpCircle
                      className="w-5 h-5 text-muted-foreground"
                      aria-label={
                        dep.vulnLookup === "unreachable"
                          ? "Vulnerability lookup unavailable"
                          : "Not checked for vulnerabilities"
                      }
                    />
                  )}
                  <div>
                    <h3 className="font-mono font-semibold">{dep.name}</h3>
                    <div className="flex items-center gap-2 mt-1">
                      <span className="font-mono text-xs text-muted-foreground">
                        {dep.version === "unknown" ? "version not pinned" : `v${dep.version}`}
                      </span>
                      {dep.isOutdated && (
                        <>
                          <span className="text-muted-foreground">→</span>
                          <span className="font-mono text-xs text-primary">v{dep.latestVersion}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {dep.scope && dep.scope !== "runtime" && (
                    <Badge variant="outline" className="text-[10px]">{dep.scope}</Badge>
                  )}
                  {/* A risk level is a result. Without a lookup there is none. */}
                  {(dep.vulnLookup === "checked" || dep.isOutdated || dep.vulnerabilities.length > 0) && (
                    <SeverityBadge severity={dep.riskLevel} />
                  )}
                  {dep.isOutdated && <Badge variant="outline" className="text-[10px] text-warning border-warning/30">Outdated</Badge>}
                </div>
              </div>
              {dep.vulnerabilities.length > 0 && (
                <div className="mt-3 space-y-1">
                  {dep.vulnerabilities.map((v) => (
                    <div key={v.id} className="text-xs text-destructive/80 bg-destructive/5 p-2 rounded">
                      <div className="flex items-center gap-2">
                        <span className="font-mono">{v.id}</span>
                        {v.severity && v.severity !== "Unknown" && (
                          <span className="text-[10px] uppercase tracking-wide opacity-70">{v.severity}</span>
                        )}
                      </div>
                      {v.summary && <p className="mt-1 opacity-80">{v.summary}</p>}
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
