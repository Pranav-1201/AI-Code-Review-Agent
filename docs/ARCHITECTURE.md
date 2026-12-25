# ARCHITECTURE — the shape of the system

A map, not implementation detail. The point is that a session can reason about
impact before writing a line, instead of re-deriving the terrain every time.

---

## What it is

A repository health analyzer. Give it a public git URL; it clones the repo, runs
a deterministic AST analysis over the source, and returns a structured report:
per-file scores, complexity, security candidates, dependencies, duplication, a
dependency graph and a health narrative.

**Every finding is deterministic.** The LLM layer is off by default and, when
on, only paraphrases findings that already exist. It never detects anything.

---

## Stack

| Layer | Technology |
|---|---|
| API | FastAPI + uvicorn (`main.py`) |
| Queue | Celery when `CELERY_BROKER_URL` is set, otherwise one background thread. One scan at a time |
| Store | SQLite with WAL (`backend/database/`) |
| Analysis | Pure Python stdlib `ast`; iterative Tarjan SCC for call graphs |
| LLM | Anthropic, gated behind `ENABLE_ANTHROPIC` + a key, paraphrase-only |
| Frontend | React 18 + TypeScript, Vite 6, Tailwind, shadcn/ui |
| Edge | Caddy, single origin, auto-TLS |
| Images | Docker Compose, sha-tagged images on GHCR |

---

## Module map

```
main.py                    API surface, run_pipeline, run_scan_pipeline
│
├── backend/app/
│   ├── api_guard.py       THE HTTP trust boundary, all of it, one file
│   ├── disk_guard.py      size watch on clone, fetch and checkout + LRU eviction
│   ├── git_client.py      how git is run against repositories nobody trusts
│   ├── scan_errors.py     every failure as a code and a sentence
│   ├── scan_deadline.py   the time limit of one scan
│   ├── observability.py   structured logging, Sentry
│   │
│   ├── analysis/          PURE — no I/O, no network, no DB
│   │   ├── ast_parser.py            per-file parse and metrics
│   │   ├── symbol_table.py          name resolution
│   │   ├── call_graph.py            interprocedural graph (Tarjan SCC)
│   │   ├── taint_analyzer.py        source→sink, intra + param-IN interproc
│   │   ├── dependency_analyzer.py   manifests, versions, OSV lookup
│   │   ├── dependency_graph.py      import graph
│   │   ├── complexity_analyzer.py   cyclomatic, nesting, time complexity
│   │   ├── dead_code_detector.py    unused imports and functions
│   │   ├── duplicate_detector.py    near-duplicate blocks
│   │   ├── cohesion_analyzer.py     file size and cohesion flags
│   │   ├── architecture_analyzer.py layering checks
│   │   ├── framework_detector.py    import-signature fingerprinting
│   │   ├── heuristic_refactor_engine.py   AST transforms, NO LLM
│   │   ├── patch_generator.py
│   │   └── js_structure.py          JS/TS structural pass
│   │
│   └── services/          ORCHESTRATION — I/O lives here
│       ├── repo_analyzer.py         analyze_repository: walk + per-file
│       ├── security_analyzer.py     the 11 finding types  ← Phase G works here
│       ├── repository_review_engine.py  assembles the final report
│       ├── quality_scorer.py        scores and health
│       ├── explanation_engine.py    prose; deterministic or LLM
│       ├── llm_service.py           one file's issues, score and suggestions
│       ├── scan_manager.py          scan store: admission, progress, reports, retention
│       ├── cache_manager.py         per-file analysis cache
│       ├── incremental.py           prior store, re-scan diffing
│       ├── scan_changes.py          new and gone findings since the previous scan
│       ├── badge.py                 the score as an SVG
│       ├── scan_queue.py            hands a scan to Celery or the local thread
│       ├── celery_app.py            queue config (reads env at IMPORT time)
│       └── tasks.py                 the Celery task
│
├── backend/benchmark/     corpus + thresholds — the accuracy gate
└── frontend/src/
    ├── lib/routes.ts      single route table — imports NOTHING
    ├── lib/api.ts         every backend call goes through here
    ├── lib/examples.ts    the stored example reports in public/examples/
    ├── lib/ink-transition.ts   the edge between the themes when one replaces the other
    ├── assets/fonts/      the three font families and their licences
    ├── components/        Layout (top bar), report/ (the sections), ui/ (shadcn)
    └── pages/             Home, Report, RepoLatest, Example, MyScans, NotFound
```

**The `analysis/` vs `services/` split is the load-bearing boundary.**
`analysis/` is pure and testable without fixtures or network. `services/` does
the I/O. A new detector belongs in one of them, not straddling both.

---

## Data flow, in one line each

1. Browser `POST /scan` with a repo URL
2. `api_guard` rate-limits, then validates the URL (this is the trust boundary)
3. `scan_manager` applies the limits and records the scan; `scan_queue` queues it
4. The repo is cloned into a persistent per-repo cache, or refreshed if cached
5. `analyze_repository` parses every file; a re-scan only re-parses changed files
6. Graphs are built; `RepositoryReviewEngine` assembles the report
7. The report goes to SQLite, each file's code in a row of its own; the browser
   streams or polls progress and loads code one file at a time

See `docs/FLOW.md` for the annotated call path with stage percentages.

---

## Trust boundaries

| Boundary | Control | Where |
|---|---|---|
| Anyone → API | Session cookie. A route that is not listed as open needs a signed-in person, and a change needs the site's own `Origin` and a header. A **middleware**, so new routes are protected by default | `api_guard.SessionGuard` |
| GitHub → account | One-time state, PKCE, no scope; the token is used once and dropped | `github_oauth.py`, `routes/accounts.py` |
| Person → person | A history shows and deletes only what its owner has. A report is open to whoever has its link | `scan_manager.py`, `services/accounts.py` |
| Other pages → API | CORS allowlist for reading, never `*`, never with the cookie | `main.py` |
| User URL → `git clone` | Host allowlist, private-IP rejection, 512-char cap | `api_guard.validate_repo_url` |
| Clone → disk | Per-repo size cap watched during clone, fetch and checkout; total cache ceiling, LRU eviction | `disk_guard.py` |
| Commit → report | A chosen commit must be on a branch or tag of the repository itself | `main._checkout_commit` |
| Request → API | 64 KB body limit; security headers on every response | `api_guard.py` |
| Abuse → resources | Per-client rate limit (shared through Redis when `REDIS_URL` is set), per-client daily and unfinished-scan limits, a queue with an end, a time limit | `api_guard.py`, `scan_manager.py` |

---

## Deliberate design decisions worth knowing

These are decisions, not accidents. Rationale in `docs/DECISIONS.md`.

- The call graph uses **stdlib Tarjan SCC, not networkx** — zero new runtime
  dependencies in the analysis layer.
- `api_guard` reads env **at call time**; `celery_app` reads at **import time**.
  The first is testable, the second is not. Copy the first.
- The clone cache keeps the **whole history without old file contents**
  (`--filter=blob:none`, not `--depth 1`), so re-scans can diff HEAD against the
  previous SHA and re-analyze only what changed. git downloads a content it
  lacks, so only commands under `disk_guard`'s limits may need one.
- Analysis prefers **false negatives over false positives** by design — except
  in the three detectors Phase G is fixing, where that principle is currently
  inverted.

---

## Known structural weak points

- `dependency_analyzer.analyze_dependencies` — cyclomatic complexity **59**
- `repository_review_engine.review_repository` — cyclomatic complexity **58**
- One worker, one scan at a time: a second worker needs a clone directory per
  scan and recovery that knows which worker owned what
