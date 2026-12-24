import { useState } from "react";

import { SeverityBadge } from "@/components/SeverityBadge";
import { ShowMore } from "@/components/ShowMore";
import { dependencyState } from "@/lib/dependencies";
import { toSeverity } from "@/lib/response-mapper";
import type { Dependency, ScanReport } from "@/lib/types";
import { plural } from "./views";

const STEP = 40;

/**
 * A clean result is a claim that the lookup ran. An unreachable database, or a
 * version nobody stated, gets its own words (DECISIONS D15).
 */
function lookup(dep: Dependency): string {
  if (dep.vulnerabilities.length > 0) return plural(dep.vulnerabilities.length, "known vulnerability", "known vulnerabilities");
  if (dep.vulnLookup === "checked") return "no known vulnerabilities";
  return dep.vulnLookup === "unreachable" ? "vulnerability lookup unavailable" : "not checked, no exact version";
}

export function DependenciesSection({ report }: { report: ScanReport }) {
  const [limit, setLimit] = useState(STEP);
  const rank = (d: Dependency) => (d.vulnerabilities.length > 0 ? 0 : d.isOutdated ? 1 : 2);
  const dependencies = [...report.dependencies].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  const count = (test: (d: Dependency) => boolean) => dependencies.filter(test).length;

  return (
    <section className="space-y-4" aria-labelledby="dependencies-title">
      <h2 id="dependencies-title" className="text-xl font-semibold">Dependencies</h2>
      {dependencies.length === 0 ? (
        <p className="text-sm text-muted-foreground">No declared dependencies were found.</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {plural(dependencies.length, "package")}: {count((d) => d.vulnerabilities.length > 0)} with known vulnerabilities,{" "}
            {count((d) => dependencyState(d) === "outdated")} outdated, {count((d) => dependencyState(d) === "current")} up to date,{" "}
            {count((d) => dependencyState(d) === "unknown")} not compared because a version is not known.
          </p>
          <ul className="divide-y divide-border/50 rounded-lg border border-border/50 bg-card">
            {dependencies.slice(0, limit).map((dep, i) => (
              <li key={`${dep.name}-${i}`} className="p-3 text-sm">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="break-all font-mono font-semibold">{dep.name}</span>
                  <span className="font-mono text-xs text-muted-foreground">
                    {dep.version === "unknown" ? dep.constraint || "version not pinned" : dep.version}
                    {dep.isOutdated && `, latest is ${dep.latestVersion}`}
                  </span>
                  {dep.scope && dep.scope !== "runtime" && <span className="text-xs text-muted-foreground">{dep.scope}</span>}
                  <span className={`text-xs sm:ml-auto ${dep.vulnerabilities.length > 0 ? "font-semibold text-destructive" : "text-muted-foreground"}`}>{lookup(dep)}</span>
                </div>
                {dep.vulnerabilities.length > 0 && (
                  <ul className="mt-2 space-y-1">
                    {dep.vulnerabilities.map((v) => (
                      <li key={v.id} className="flex flex-wrap items-baseline gap-2 text-xs">
                        {v.severity !== "Unknown" && <SeverityBadge severity={toSeverity(v.severity)} />}
                        <span className="font-mono">{v.id}</span>
                        <span className="text-muted-foreground">{v.summary}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
          <ShowMore shown={Math.min(limit, dependencies.length)} total={dependencies.length} step={STEP} what="packages" onMore={() => setLimit(limit + STEP)} />
        </>
      )}
    </section>
  );
}
