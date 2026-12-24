import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Trash2 } from "lucide-react";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { plural, scoreClass } from "@/components/report/views";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useSession } from "@/context/SessionContext";
import { deleteScan, listScans } from "@/lib/api";
import { repoTitle } from "@/lib/source-links";
import type { WireScanRow } from "@/lib/wire-types";

function describe(row: WireScanRow): string {
  if (row.status === "error") return "failed";
  if (row.status !== "complete") return "not finished";
  const numbers = `${plural(row.issues_found ?? 0, "finding")} in ${plural(row.files_analyzed ?? 0, "file")}`;
  return row.expired ? `${numbers}, report deleted` : numbers;
}

export default function MyScans() {
  const [rows, setRows] = useState<WireScanRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [deleting, setDeleting] = useState<WireScanRow | null>(null);
  const { ready, user, canSignIn } = useSession();
  const login = user?.login;

  useEffect(() => {
    // The session comes first: asking for it also clears a cookie that ended.
    if (!ready) return;
    let gone = false;
    listScans().then(
      (list) => { if (!gone) { setRows(list); setError(null); } },
      (err: Error) => { if (!gone) setError(err.message); });
    return () => { gone = true; };
  }, [attempt, ready, login]);

  const remove = async ({ id }: WireScanRow) => {
    await deleteScan(id);
    setRows((list) => list?.filter((row) => row.id !== id) ?? null);
  };

  return (
    <section className="mx-auto max-w-4xl space-y-10">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">My scans</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {user ? "Everything you have scanned, on all your devices."
            : `Kept for 90 days in this browser.${canSignIn ? " Sign in to have them everywhere." : ""}`}
        </p>
      </div>
      {error ? (
        <div role="alert" className="space-y-3 text-sm">
          <p>{error}</p>
          <Button variant="outline" size="sm" onClick={() => setAttempt(attempt + 1)}>Try again</Button>
        </div>
      ) : rows === null ? (
        <div role="status" className="space-y-2"><span className="sr-only">Loading</span><Skeleton className="h-16" /><Skeleton className="h-16" /></div>
      ) : rows.length === 0 ? (
        <p>No scans yet. <Link to="/" className="text-link underline underline-offset-2">Scan a repository</Link></p>
      ) : (
        <ul className="divide-y divide-border/50 rounded-lg border border-border/50 bg-card">
          {rows.map((row) => (
            <li key={row.id} className="flex items-center">
              <Link to={`/r/${row.id}`} className="flex min-w-0 flex-1 items-center gap-4 p-4 hover:bg-secondary/40">
                <span className={`w-10 shrink-0 text-center font-mono text-xl font-bold ${row.status === "complete" ? scoreClass(row.health_score ?? 0) : "text-muted-foreground"}`}>
                  {row.status === "complete" ? row.health_score : "–"}
                </span>
                <span className="min-w-0">
                  <span className="block break-all font-semibold">{repoTitle(row.repo ?? "")}</span>
                  <span className="mt-1 block text-sm text-muted-foreground">
                    {row.timestamp && `${new Date(row.timestamp).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}, `}
                    {row.commit_sha && <>commit <code>{row.commit_sha.slice(0, 7)}</code>, </>}
                    {describe(row)}
                  </span>
                </span>
              </Link>
              {(row.status === "complete" || row.status === "error") && (
                <button
                  type="button" onClick={() => setDeleting(row)}
                  aria-label={`Delete the scan of ${repoTitle(row.repo ?? "")}`}
                  className="mr-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary/40 hover:text-foreground"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {deleting && (
        <ConfirmDialog
          title={`Delete the scan of ${repoTitle(deleting.repo ?? "")}?`} action="Delete"
          onConfirm={() => remove(deleting)} onClose={() => setDeleting(null)}
        >
          <p>The report is deleted and its link stops working, unless somebody else asked for the same scan. It cannot be undone.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}
