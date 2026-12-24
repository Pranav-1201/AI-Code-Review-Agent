import { SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";

import { ShowMore } from "@/components/ShowMore";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { allFindings, filterFindings, groupFindings, SEVERITIES } from "@/lib/finding-groups";
import type { ScanReport } from "@/lib/types";
import { FindingRow } from "./FindingRow";
import { plural } from "./views";

const GROUPS = 15;
const selectClass = "h-10 rounded-md border border-input bg-card px-3 text-sm";

interface FindingsSectionProps {
  report: ScanReport;
  /** Print every finding with its explanation, not one screen of them. */
  printing?: boolean;
}

export function FindingsSection({ report, printing = false }: FindingsSectionProps) {
  // The filter is in the address, so a filtered list can be linked.
  const [params, setParams] = useSearchParams();
  const filter = {
    severity: params.get("severity") ?? "",
    category: params.get("type") ?? "",
    text: params.get("q") ?? "",
    scope: params.get("in") ?? "",
  };
  const filterKey = Object.values(filter).join("\n");
  const [more, setMore] = useState({ filterKey, groups: GROUPS });
  const limit = printing ? Infinity : more.filterKey === filterKey ? more.groups : GROUPS;
  const active = [filter.severity, filter.category, filter.scope].filter(Boolean).length;
  // A list that is filtered from the address must show by what.
  const [showFilters, setShowFilters] = useState(active > 0);

  const all = allFindings(report);
  const found = filterFindings(all, filter);
  const groups = groupFindings(found);
  const categories = [...new Set(all.map((f) => f.category).filter(Boolean))].sort() as string[];

  const set = (name: string, value: string) =>
    setParams((old) => {
      const next = new URLSearchParams(old);
      if (value) next.set(name, value);
      else next.delete(name);
      return next;
    }, { replace: true, preventScrollReset: true });

  return (
    <section className="space-y-6" aria-labelledby="findings-title">
      <h2 id="findings-title" className="text-2xl font-semibold">Findings</h2>
      {all.length === 0 ? <p className="text-muted-foreground">No findings in this scan.</p> : (
        <>
          <div className="space-y-3 print:hidden">
            <div className="flex gap-2">
              <Input
                type="search" aria-label="Search findings and paths" placeholder="Search"
                value={filter.text} onChange={(e) => set("q", e.target.value)} className="min-w-0 flex-1 bg-card"
              />
              <Button
                type="button" variant="outline" aria-expanded={showFilters} aria-controls="finding-filters"
                onClick={() => setShowFilters(!showFilters)}
              >
                <SlidersHorizontal aria-hidden="true" /> Filters{active > 0 && ` (${active})`}
              </Button>
            </div>
            <div id="finding-filters" hidden={!showFilters}>
              <div className="flex flex-wrap gap-2">
                <select aria-label="Severity" value={filter.severity} onChange={(e) => set("severity", e.target.value)} className={selectClass}>
                  <option value="">All severities</option>
                  {SEVERITIES.map((s) => <option key={s}>{s}</option>)}
                </select>
                <select aria-label="Type" value={filter.category} onChange={(e) => set("type", e.target.value)} className={selectClass}>
                  <option value="">All types</option>
                  {categories.map((c) => <option key={c}>{c}</option>)}
                </select>
                {all.some((f) => f.inTests) && (
                  <select aria-label="Files" value={filter.scope} onChange={(e) => set("in", e.target.value)} className={selectClass}>
                    <option value="">All files</option>
                    <option value="production">Without test files</option>
                    <option value="tests">Test files only</option>
                  </select>
                )}
              </div>
            </div>
          </div>
          <p role="status" className="text-sm text-muted-foreground">
            {found.length === all.length
              ? `${plural(all.length, "finding")}, ${plural(groups.length, "kind")}.`
              : `${found.length} of ${plural(all.length, "finding")} match, ${plural(groups.length, "kind")}.`}
          </p>
          <ul className="divide-y divide-border border-y border-border">
            {groups.slice(0, limit).map((group) => (
              <li key={group.key}><FindingRow group={group} printing={printing} /></li>
            ))}
          </ul>
          <ShowMore
            shown={Math.min(limit, groups.length)} total={groups.length} step={GROUPS} what="kinds"
            onMore={() => setMore({ filterKey, groups: limit + GROUPS })}
          />
        </>
      )}
    </section>
  );
}
