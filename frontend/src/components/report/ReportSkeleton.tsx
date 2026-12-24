import { Skeleton } from "@/components/ui/skeleton";

/** The shape of a report while it loads, so that nothing jumps when it does. */
export function ReportSkeleton() {
  return (
    <div role="status" data-testid="route-fallback" className="mx-auto max-w-4xl space-y-10">
      <span className="sr-only">Loading the report</span>
      <Skeleton className="h-9 w-64 max-w-full" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-56 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}
