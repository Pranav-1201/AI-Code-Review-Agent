import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useStartScan } from "@/hooks/useStartScan";
import { EXAMPLES } from "@/lib/examples";
import { SUPPORTED_LANGUAGES } from "@/lib/languages";

export default function Home() {
  const [repoUrl, setRepoUrl] = useState("");
  const [commit, setCommit] = useState("");
  const { start, starting, error } = useStartScan();
  const commitOk = commit === "" || /^[0-9a-f]{40}$/i.test(commit);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (repoUrl.trim() && commitOk && !starting) start(repoUrl.trim(), commit);
  };

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Scan a public repository</h1>
        <p className="mt-1 text-muted-foreground">
          Get a report on its security, code quality and dependencies, at a link you can share.
        </p>
      </div>

      <Card>
        <CardContent className="pt-6">
          <form onSubmit={submit} className="space-y-4">
            <div className="space-y-1">
              <label htmlFor="repo" className="text-sm font-medium">Repository address</label>
              <div className="flex flex-col gap-3 sm:flex-row">
                <Input
                  id="repo" type="url" required inputMode="url" autoComplete="off"
                  placeholder="https://github.com/username/repository"
                  value={repoUrl} onChange={(e) => setRepoUrl(e.target.value)}
                  className="bg-background font-mono text-sm"
                />
                <Button type="submit" disabled={starting || !commitOk} className="sm:min-w-[120px]">
                  {starting ? "Starting..." : "Scan"}
                </Button>
              </div>
            </div>
            <div className="space-y-1">
              <label htmlFor="commit" className="text-xs text-muted-foreground">
                Commit (optional, the latest one if empty)
              </label>
              <Input
                id="commit" placeholder="Full 40-character SHA" autoComplete="off"
                value={commit} onChange={(e) => setCommit(e.target.value.trim())}
                className="bg-background font-mono text-sm"
                aria-invalid={!commitOk} aria-describedby={commitOk ? undefined : "commit-error"}
              />
              {!commitOk && (
                <p id="commit-error" className="text-xs text-destructive">
                  Enter all 40 characters of the commit SHA.
                </p>
              )}
            </div>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <p className="text-xs text-muted-foreground">
              Analyses {SUPPORTED_LANGUAGES.join(", ")}. Files in other languages are skipped.
            </p>
          </form>
        </CardContent>
      </Card>

      <section aria-labelledby="examples-title" className="space-y-3">
        <h2 id="examples-title" className="text-lg font-semibold">Example reports</h2>
        <ul className="grid gap-3 sm:grid-cols-2">
          {EXAMPLES.map((example) => (
            <li key={example.name}>
              <Link to={`/example/${example.name}`} className="block rounded-lg border border-border bg-card p-4 hover:bg-secondary/40">
                <span className="block font-semibold">{example.repo}</span>
                <span className="block text-sm text-muted-foreground">{example.about}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
