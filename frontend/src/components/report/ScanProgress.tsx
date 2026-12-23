import { Progress } from "@/components/ui/progress";
import type { WireScanStatus } from "@/lib/wire-types";
import { repoTitle } from "@/lib/source-links";

const STAGES = [
  { id: "queued", label: "Waiting to start" },
  { id: "cloning", label: "Downloading the repository" },
  { id: "discovery", label: "Finding the source files" },
  { id: "dependencies", label: "Reading the dependencies" },
  { id: "analysis", label: "Analysing the files" },
  { id: "finalizing", label: "Computing the scores" },
];

/** A scan that has not finished. The address stays and turns into the report. */
export function ScanProgress({ status }: { status: WireScanStatus }) {
  const current = STAGES.findIndex((stage) => stage.id === status.stage);
  const counted = status.total_files ? `${status.files_processed ?? 0} of ${status.total_files} files` : "";
  return (
    <section className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="break-words text-3xl font-bold tracking-tight">Scanning {repoTitle(status.repo ?? "")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          The report appears here. You can close this page and come back to the same address.
        </p>
      </div>
      <div className="space-y-2">
        <Progress value={status.progress} aria-label="Scan progress" className="h-2" />
        <p role="status" className="text-sm">
          {status.queue_position
            ? `Waiting: number ${status.queue_position} in the queue`
            : [STAGES[current]?.label ?? "Working", counted].filter(Boolean).join(", ")}
        </p>
      </div>
      <ol className="space-y-1 text-sm">
        {STAGES.map((stage, i) => (
          <li
            key={stage.id} aria-current={i === current ? "step" : undefined}
            className={i === current ? "font-medium" : "text-muted-foreground"}
          >
            {stage.label}{i < current && ", done"}
          </li>
        ))}
      </ol>
    </section>
  );
}
