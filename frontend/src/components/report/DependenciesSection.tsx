import { useState } from "react";

import { Disclosure } from "@/components/Disclosure";
import { SeverityBadge } from "@/components/SeverityBadge";
import { ShowMore } from "@/components/ShowMore";
import { dependencyState } from "@/lib/dependencies";
import { toSeverity } from "@/lib/response-mapper";
import type { Dependency, ScanReport } from "@/lib/types";
import { plural } from "./views";

const STEP = 20;

/**
 * A clean result is a claim that the lookup ran. An unreachable database, or a
 * version nobody stated, gets its own words (DECISIONS D15).
 */
function lookup(dep: Dependency): string {
  if (dep.vulnerabilities.length > 0) return plural(dep.vulnerabilities.length, "known vulnerability", "known vulnerabilities");
  if (dep.vulnLookup === "checked") return "no known vulnerabilities";
  return dep.vulnLookup === "unreachable" ? "vulnerability lookup unavailable" : "not checked, no exact version";
}

const isProblem = (d: Dependency) => d.vulnerabilities.length > 0 || d.isOutdated;

/** Packages with a known problem. The others are one click away. */
export function DependenciesSection({ report }: { report: ScanReport }) {
  const rank = (d: Dependency) => (d.vulnerabilities.length > 0 ? 0 : d.isOutdated ? 1 : 2);
  const all = [...report.dependencies].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  const problems = all.filter(isProblem);
  const others = all.filter((d) => !isProblem(d));
  const count = (test: (d: Dependency) => boolean) => all.filter(test).length;
  const vulnerable = count((d) => d.vulnerabilities.length > 0);
  const outdated = count((d) => d.isOutdated);
  // Nothing found is not the same as checked and fine.
  const unchecked = count((d) => d.vulnLookup !== "checked" && d.vulnerabilities.length === 0);

  return (
    <section className="space-y-6" aria-labelledby="dependencies-title">
      <h2 id="dependencies-title" className="text-2xl font-semibold">Dependencies</h2>
      {all.length === 0 ? (
        <p className="text-muted-foreground">No declared dependencies were found.</p>
      ) : (
        <>
          <p className="text-lg">
            {vulnerable > 0
              ? `${vulnerable} of ${plural(all.length, "package")} ${vulnerable === 1 ? "has" : "have"} known vulnerabilities.`
              : unchecked === all.length ? `${plural(all.length, "package")}. None could be checked for known vulnerabilities.`
              : `No known vulnerabilities were found in ${plural(all.length, "package")}.`}
            {unchecked > 0 && unchecked < all.length && ` ${unchecked} could not be checked.`}
            {outdated > 0 && ` ${outdated} ${outdated === 1 ? "is" : "are"} outdated.`}
          </p>
          {problems.length > 0 && <Packages list={problems} />}
          {others.length > 0 && (
            <div className="border-t border-border">
              <Disclosure title={problems.length > 0 ? "The other packages" : "All packages"} hint={others.length}>
                <p className="mb-4 text-sm text-muted-foreground">
                  Of {plural(all.length, "package")}: {vulnerable} with known vulnerabilities,{" "}
                  {count((d) => dependencyState(d) === "outdated")} outdated, {count((d) => dependencyState(d) === "current")} up to date,{" "}
                  {count((d) => dependencyState(d) === "unknown")} not compared because a version is not known.
                </p>
                <Packages list={others} />
              </Disclosure>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function Packages({ list }: { list: Dependency[] }) {
  const [limit, setLimit] = useState(STEP);
  return (
    <>
      <ul className="divide-y divide-border border-y border-border">
        {list.slice(0, limit).map((dep, i) => (
          <li key={`${dep.name}-${i}`} className="py-4 text-sm">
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
              <details className="mt-2">
                <summary className="min-h-6 cursor-pointer text-muted-foreground">Details</summary>
                <ul className="mt-2 space-y-2">
                  {dep.vulnerabilities.map((v) => (
                    <li key={v.id} className="flex flex-wrap items-baseline gap-2 text-xs">
                      {v.severity !== "Unknown" && <SeverityBadge severity={toSeverity(v.severity)} />}
                      <span className="font-mono">{v.id}</span>
                      <span className="text-muted-foreground">{v.summary}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </li>
        ))}
      </ul>
      <ShowMore shown={Math.min(limit, list.length)} total={list.length} step={STEP} what="packages" onMore={() => setLimit(limit + STEP)} />
    </>
  );
}
