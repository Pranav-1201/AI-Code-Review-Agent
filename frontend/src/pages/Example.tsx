import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";

import { Message } from "@/components/Message";
import { ReportSkeleton } from "@/components/report/ReportSkeleton";
import { ReportView } from "@/components/report/ReportView";
import { EXAMPLES } from "@/lib/examples";
import { mapApiResponse } from "@/lib/response-mapper";
import type { ScanReport } from "@/lib/types";

/** /example/<name>: a stored report. It needs no backend. */
export default function Example() {
  const { name } = useParams();
  const known = EXAMPLES.some((example) => example.name === name);
  const [loaded, setLoaded] = useState<{ name?: string; report?: ScanReport } | null>(null);

  useEffect(() => {
    if (!known) return;
    const controller = new AbortController();
    fetch(`/examples/${name}.json`, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.json();
      })
      .then(({ repo, result }) =>
        setLoaded({ name, report: { ...mapApiResponse(result, repo, name), example: true } }))
      .catch(() => { if (!controller.signal.aborted) setLoaded({ name }); });
    return () => controller.abort();
  }, [known, name]);

  if (known && loaded?.name !== name) return <ReportSkeleton />;
  if (known && loaded?.report) return <ReportView report={loaded.report} />;
  return (
    <Message title={known ? "The example could not be loaded" : "No such example"}>
      <Link to="/" className="text-link underline underline-offset-2">Back to the start</Link>
    </Message>
  );
}
