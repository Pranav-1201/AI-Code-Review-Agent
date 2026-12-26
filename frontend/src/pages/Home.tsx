import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { Disclosure } from "@/components/Disclosure";
import { Button } from "@/components/ui/button";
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
    <div className="mx-auto max-w-2xl space-y-16 sm:pt-10">
      <div className="space-y-8">
        <div>
          <h1 className="text-4xl font-bold tracking-tight sm:text-5xl">Scan a public repository</h1>
          <p className="mt-4 text-lg text-muted-foreground">
            Repograde tells you what to fix first, in one report that you can share as a link.
          </p>
        </div>

        <form onSubmit={submit} className="space-y-3">
          <label htmlFor="repo" className="block text-sm font-medium">Repository address</label>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Input
              id="repo" type="url" required inputMode="url" autoComplete="off"
              placeholder="https://github.com/username/repository"
              value={repoUrl} onChange={(e) => setRepoUrl(e.target.value)}
              className="h-12 bg-card font-mono text-sm"
            />
            <Button type="submit" size="lg" disabled={starting || !commitOk} className="h-12 sm:min-w-[120px]">
              {starting ? "Starting..." : "Scan"}
            </Button>
          </div>
          {!commitOk && (
            <p id="commit-error" className="text-sm text-destructive">
              Enter all 40 characters of the commit SHA.
            </p>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <p className="text-sm text-muted-foreground">
            Reads {SUPPORTED_LANGUAGES.join(", ")}. Files in other languages are skipped.
            Security checks are for Python. <Link to="/method" className="underline hover:text-foreground">What it checks</Link>
          </p>
          <Disclosure title="Scan a specific commit" className="border-b-0 text-sm">
            <div className="space-y-2">
              <label htmlFor="commit" className="block">Commit (the latest one if empty)</label>
              <Input
                id="commit" placeholder="Full 40-character SHA" autoComplete="off"
                value={commit} onChange={(e) => setCommit(e.target.value.trim())}
                className="bg-card font-mono text-sm"
                aria-invalid={!commitOk} aria-describedby={commitOk ? undefined : "commit-error"}
              />
            </div>
          </Disclosure>
        </form>
      </div>

      <section aria-labelledby="examples-title">
        <h2 id="examples-title" className="mb-3 text-lg font-semibold">Or look at an example</h2>
        <ul className="divide-y divide-border border-y border-border">
          {EXAMPLES.map((example) => (
            <li key={example.name}>
              <Link to={`/example/${example.name}`} className="block py-4 hover:text-link">
                <span className="block font-medium">{example.repo}</span>
                <span className="block text-sm text-muted-foreground">{example.about}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
