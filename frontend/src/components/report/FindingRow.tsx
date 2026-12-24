import { useState } from "react";

import { Chevron } from "@/components/Disclosure";
import { Advice, FindingCard } from "@/components/FindingCard";
import { SeverityBadge } from "@/components/SeverityBadge";
import { ShowMore } from "@/components/ShowMore";
import type { FindingGroup } from "@/lib/finding-groups";
import { plural } from "./views";

const PLACES = 5;

/** What every place of a group says is said once, above the places. */
function shared(group: FindingGroup, field: "whyItMatters" | "howToFix") {
  const text = group.items[0][field];
  return group.items.every((item) => item[field] === text) ? text : undefined;
}

interface FindingRowProps {
  group: FindingGroup;
  printing?: boolean;
  /** On the page of one file, which needs no "in 1 file". */
  inFile?: boolean;
}

/** One kind of finding in a list: the finding, or all its places. */
export function FindingRow({ group, printing = false, inFile = false }: FindingRowProps) {
  return group.items.length === 1
    ? <FindingCard finding={group.items[0]} forceOpen={printing} />
    : <Places group={group} printing={printing} inFile={inFile} />;
}

function Places({ group, printing, inFile }: Required<FindingRowProps>) {
  const [opened, setOpened] = useState(false);
  const [places, setPlaces] = useState(PLACES);
  const open = opened || printing;
  const shown = printing ? group.items.length : places;
  const files = new Set(group.items.map((item) => item.filePath)).size;
  const whyItMatters = shared(group, "whyItMatters");
  const howToFix = shared(group, "howToFix");
  return (
    <details open={open} onToggle={(e) => { if (!printing) setOpened(e.currentTarget.open); }}>
      <summary className="flex cursor-pointer list-none flex-col gap-2 rounded-sm py-4 hover:text-link sm:flex-row sm:gap-4 [&::-webkit-details-marker]:hidden">
        <SeverityBadge severity={group.severity} className="self-start" />
        <span className="flex min-w-0 flex-1 items-start gap-3">
          <span className="min-w-0 flex-1">
            <span className="block font-medium">{group.title}</span>
            <span className="mt-1 block text-sm text-muted-foreground">{group.items.length} times{!inFile && ` in ${plural(files, "file")}`}</span>
          </span>
          <Chevron open={open} />
        </span>
      </summary>
      {open && (
        <div className="space-y-4 pb-6 sm:pl-[6.75rem]">
          <Advice whyItMatters={whyItMatters} howToFix={howToFix} />
          <ul className="divide-y divide-border/60">
            {group.items.slice(0, shown).map((item, i) => (
              <li key={i}>
                <FindingCard
                  asPlace forceOpen={printing}
                  finding={{ ...item, whyItMatters: whyItMatters ? undefined : item.whyItMatters, howToFix: howToFix ? undefined : item.howToFix }}
                />
              </li>
            ))}
          </ul>
          <ShowMore shown={Math.min(shown, group.items.length)} total={group.items.length} step={PLACES * 2} what="places" onMore={() => setPlaces(places + PLACES * 2)} />
        </div>
      )}
    </details>
  );
}
