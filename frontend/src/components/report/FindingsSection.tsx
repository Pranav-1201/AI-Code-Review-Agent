import { useState } from "react";
import { useSearchParams } from "react-router-dom";

import { FindingCard } from "@/components/FindingCard";
import { SeverityBadge } from "@/components/SeverityBadge";
import { ShowMore } from "@/components/ShowMore";
import { Input } from "@/components/ui/input";
import { allFindings, filterFindings, groupFindings, SEVERITIES, type FindingGroup } from "@/lib/finding-groups";
import type { ScanReport } from "@/lib/types";
import { plural } from "./views";

const GROUPS = 25;
const PLACES = 10;
const selectClass = "h-9 rounded-md border border-input bg-card px-2 text-sm";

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
    <section className="space-y-4" aria-labelledby="findings-title">
      <h2 id="findings-title" className="text-xl font-semibold">Findings</h2>
      {all.length === 0 ? <p className="text-sm text-muted-foreground">No findings in this scan.</p> : (
        <>
          <div className="flex flex-wrap gap-2 print:hidden">
            <Input
              type="search" aria-label="Search findings and paths" placeholder="Search findings and paths"
              value={filter.text} onChange={(e) => set("q", e.target.value)}
              className="h-9 basis-full bg-card sm:min-w-[200px] sm:flex-1 sm:basis-0"
            />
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
          <p role="status" className="text-sm text-muted-foreground">
            {found.length === all.length
              ? `${plural(all.length, "finding")}, ${plural(groups.length, "kind")}.`
              : `${found.length} of ${plural(all.length, "finding")} match, ${plural(groups.length, "kind")}.`}
          </p>
          <ul className="space-y-2">
            {groups.slice(0, limit).map((group) => (
              <li key={group.key}>
                {group.items.length === 1
                  ? <FindingCard finding={group.items[0]} forceOpen={printing} />
                  : <Group group={group} printing={printing} />}
              </li>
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

function Group({ group, printing }: { group: FindingGroup; printing: boolean }) {
  const [open, setOpen] = useState(false);
  const [places, setPlaces] = useState(PLACES);
  const shown = printing ? group.items.length : places;
  const files = new Set(group.items.map((item) => item.filePath)).size;
  return (
    <details
      open={open || printing} onToggle={(e) => { if (!printing) setOpen(e.currentTarget.open); }}
      className="rounded-lg bg-secondary/20 p-3"
    >
      <summary className="flex cursor-pointer items-start gap-3">
        <SeverityBadge severity={group.severity} />
        <span className="min-w-0 flex-1 text-sm font-semibold">
          {group.title}
          <span className="block text-xs font-normal text-muted-foreground">
            {group.items.length} times in {plural(files, "file")}{group.category && `, ${group.category}`}
          </span>
        </span>
      </summary>
      {(open || printing) && (
        <div className="mt-3 space-y-2">
          {group.items.slice(0, shown).map((item, i) => <FindingCard key={i} finding={item} forceOpen={printing} />)}
          <ShowMore shown={Math.min(shown, group.items.length)} total={group.items.length} step={PLACES} what="places" onMore={() => setPlaces(places + PLACES)} />
        </div>
      )}
    </details>
  );
}
