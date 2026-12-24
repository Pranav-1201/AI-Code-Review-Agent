# FLOW — how execution actually travels

Bugs live in the gaps between files. This traces the real call path with real
line numbers, so the gaps are visible.

Path 1 names functions, not lines, since 2026-12-23. The same goes for the others.

---

## Path 1 — a scan, end to end

This is the path that matters. Almost every bug in this project is somewhere on
it.

### Stage 0 — request arrives

`@app.post("/scan")` in `main.py` → `start_scan(payload, request)`

Before this runs, four middlewares have already executed. Order matters and is
deliberate: CORS is registered **after** auth and the size limit so it sits
*outside* them, which is why a 401 or a 413 still comes back with CORS headers and the browser can show
"unauthorized" instead of an opaque network error.

```
request
  └─ SecurityHeaders             api_guard     (outermost, so every response has them)
      └─ CORSMiddleware
          └─ BodySizeLimit       api_guard     64 KB, counted as it arrives, 413
              └─ require_api_key main.py       OPTIONS is exempt by design
                  └─ route handler
```

### Stage 1 — the trust boundary

Inside `start_scan`, in this order — and the order is the point:

1. `api_guard.check_rate_limit("scan", client_identity(request))` — **rate limit
   first**, so a flood of malformed URLs is shed as cheaply as valid ones.
   Returns a retry-after → `429`.
2. `api_guard.validate_repo_url(payload.repo_path)` — host allowlist, private-IP
   rejection, length cap, owner/repository path. Returns the canonical address,
   which keys the clone cache. Raises `RepoUrlError` → `422`.
3. `scan_manager.admit_scan(...)` → `(scan_id, created)`, in one transaction. The
   same repository, depth and commit that has not finished is **joined**:
   `created` is False and nothing is queued. Then the limits: unfinished scans
   per client, waiting scans in total, new scans per client per day → `429` or
   `503` with `Retry-After`.
4. `scan_queue.submit(...)` when it is new.

`submit` sends the job to Celery when a broker is configured, with a hard time
limit. **Without one, a single background thread of this process runs the jobs
in order.** Both call `run_scan_task`, which defers to `main.run_scan_pipeline`,
which is what makes a monkeypatch of that name work in tests. In a test, call
`scan_queue.wait_idle()` before looking at what a scan did.

Returns `{"scan_id": ...}` at once. The scan is `queued`, and `GET /scan/{id}`
reports its `queue_position`, until a worker takes it. **One scan runs at a
time**, because two scans of one repository would share its clone directory.

### Stage 2 — the pipeline

`run_scan_pipeline` starts the clock (`scan_deadline.time_limit`) →
`_run_scan_pipeline`

```
_run_scan_pipeline(scan_id, repo_url, explanation_depth, commit)
│
├─ repo_dir = CLONE_CACHE / md5(repo_url)
│
├─ disk_guard sweep                      ← OUTSIDE the main try block, on purpose
│    Best-effort. An exception here would escape before complete_scan() runs and
│    strand the scan in a non-terminal state with no error shown to the user.
│    Eviction is housekeeping, not part of the scan's contract.
│    `keep` is this scan's own key, so a sweep can never delete the clone this
│    run is about to reuse.
│
├─ incremental.load_prior(repo_url)
│   ├─ HIT  → update_scan(..., "cloning", 5)   refresh cached clone
│   │         since_sha, prior_files ← prior
│   └─ MISS → update_scan(..., "cloning", 5)   full clone WITH history
│             (deliberately not --depth 1, so future re-scans can diff)
│
├─ commit given → _checkout_commit: fetch all branches and tags, refuse a commit
│                 that none of them has, check it out
│                 (every clone, fetch and checkout runs under the size watch)
│
├─ update_scan(..., "analyzing", 15)
├─ result = run_pipeline(repo_dir, scan_id, since_sha, prior_files, depth)
│
├─ files_data = result.pop("_files_data")     internal, never persisted
├─ update_scan(..., "finalizing", 90)
├─ incremental.head_sha(repo_dir) → save prior for next time
├─ result gets commit_sha and scanned_at
└─ complete_scan(scan_id, result)
     splits each file's code into its own compressed row (scan_files), stores
     the slim report and the history numbers, deletes scans over the limits
```

Failure path: the `except` calls `complete_scan` with
`scan_errors.classify(e)`: a code and a sentence. The exception goes to the log.
Every failure still reaches a terminal state — which is exactly why the disk
sweep is kept outside the try.

### Stage 3 — the analysis itself

`run_pipeline(repo_path, ...)`

```
run_pipeline
│
├─ paths = list_source_files(repo_path)
│     Only the first MAX_SCAN_FILES (default 2000) are analysed. The rest are
│     counted in files_over_limit, and the page says the report is partial.
│
├─ files = analyze_repository(repo_path, since_sha, prior_files, file_paths)
│     backend/app/services/repo_analyzer.py
│     Walks the tree, parses each file, returns per-file dicts.
│     INCREMENTAL: with since_sha + prior_files it re-analyzes only
│     git-diff-changed files and reuses the rest.
│     Per file this produces: functions, imports, dead_code, code_smells,
│     complexity_metrics, cyclomatic_complexity, documentation_coverage,
│     file_type (production/test), file_role, cohesion.
│
├─ dependency_graph = build_dependency_graph(files)
├─ call_graph       = build_call_graph(files)
│
└─ engine = RepositoryReviewEngine()
   result = engine.review_repository(repo_path, files, explanation_depth)
        Assembles summary, insights, per-file entries, dependencies,
        duplicates and the graph into the final report JSON.
```

**Where security findings are produced:** inside the per-file analysis, via
`backend/app/services/security_analyzer.py`. That file is where Phase G works.
The AST visitors that matter:

- `visit_Call` — dangerous functions, command injection, deserialization
- `visit_BinOp` — SQL injection via string concatenation
- `visit_JoinedStr` — SQL injection via f-string ← **S2 lives here**
- `visit_Attribute` — weak crypto (`hashlib.md5` / `sha1`), with a
  context classifier that correctly suppresses SHA-1 under HMAC

### Stage 4 — the browser gets the result

Two routes, and the frontend uses both:

- `GET /scan/{id}/stream` — SSE progress. **EventSource cannot set headers**, so
  this one route accepts `?api_key=` as a fallback. Scoped to this route only,
  because query strings land in proxy logs and browser history. It closes after
  15 minutes without an error frame, and the page goes on by polling.
- `GET /scan/{id}` — polling fallback when SSE is unavailable.

The report has no source code in it. The Files section asks for one file at
a time with `GET /scan/{id}/file?path=`, which looks the path up in the scan's
stored rows and never opens it on disk (`frontend/src/hooks/useFileCode.ts`).

The page's own time limit starts when the scan does, not while it waits.

---

## Path 2 — the frontend calling the backend

Every call funnels through one module. This is deliberate: pages used
to hold raw `fetch("http://localhost:8000/...")` calls, which were invisible to
the API-base and API-key handling.

```
frontend/src/lib/api.ts
├─ API_BASE  = VITE_API_BASE ?? "http://localhost:8000"   ← BUILD-time inline
├─ API_KEY   = VITE_API_KEY                               ← BUILD-time inline
├─ apiHeaders(extra)  → adds X-API-Key when present
└─ startScan / getScanStatus / getFileCode / listScans
```

**`VITE_*` values are inlined at build time, not read at runtime.** Changing one
requires a rebuild, not a restart. This is the single most common source of
"I changed the env var and nothing happened".

### The origin trap that broke the app (fixed in `03dccba`)

```
Vite dev server  :8080  ──►  backend  :8000
                              └─ CORS allowlist: localhost:8080, :5173
                                                 127.0.0.1:8080, :5173
```

If Vite is not on 8080, the browser's `Origin` falls outside that allowlist and
**every preflight returns 400 `Disallowed CORS origin`** — while the uvicorn log
shows only a bare `OPTIONS /scan 400`, because Starlette puts the reason in the
response body where only the browser console sees it.

`strictPort: true` now prevents the drift. Two tests pin the Vite port to the
backend allowlist, because they are in different languages with nothing else
connecting them.

---

## Path 3 — from an address to a report

```
/r/<id>                 pages/Report.tsx
└─ useReport(id)        loading, scanning, ready, expired, failed, missing, unreachable
   ├─ GET /scan/{id}    finished: the report. Not finished: follow the stream
   └─ mapApiResponse    the only place that knows the backend's field names
      └─ ReportView     ?view=summary|findings|files|dependencies|structure
```

The address is the only state: the open section, the open file and the filters
are in its query, so reload, back and a shared link give the same page. `/r/<id>`
exists as soon as `POST /scan` answers.

- `/repo/<host>/<path>` asks `GET /repo/{path}` for the newest finished scan of
  the default branch, and goes to `/r/<id>`.
- `/scans` asks `GET /scans?ids=` for the scans whose ids this browser kept
  (`lib/my-scans.ts`). The server has no list per person.
- `/example/<name>` reads a file in `public/examples/` and asks the API nothing.
- `GET /badge/{path}.svg` is public: an image in a README cannot send a key.
- A report that was deleted leaves its row, so its address offers to scan the
  same commit again.
