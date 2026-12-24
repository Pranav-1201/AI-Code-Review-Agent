import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Severity } from "@/lib/types";

interface SeverityBadgeProps {
  severity: Severity;
  className?: string;
}

/** How many of the four bars are filled, so that no level depends on its colour. */
const severityConfig: Record<Severity, { bars: number; className: string }> = {
  // Not reachable from untrusted input, such as code only the operator can run.
  Info: { bars: 0, className: "border-border text-muted-foreground" },
  Low: { bars: 1, className: "border-border text-muted-foreground" },
  Medium: { bars: 2, className: "border-warning/50 text-warning" },
  High: { bars: 3, className: "border-high/50 text-high" },
  Critical: { bars: 4, className: "border-destructive bg-destructive text-destructive-foreground [print-color-adjust:exact]" },
};

export function SeverityBadge({ severity, className }: SeverityBadgeProps) {
  const { bars, className: colours } = severityConfig[severity];
  return (
    <Badge variant="outline" className={cn("min-w-[5.75rem] shrink-0 gap-1.5 text-xs", colours, className)}>
      <svg viewBox="0 0 14 10" className="h-2.5 w-3.5 shrink-0" fill="currentColor" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <rect key={i} x={i * 4} y={6 - i * 2} width="2" height={4 + i * 2} opacity={i < bars ? 1 : 0.3} />
        ))}
      </svg>
      {severity}
    </Badge>
  );
}
