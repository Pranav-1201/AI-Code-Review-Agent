# Deployment — job queue & containers (Phase 6 / Chunk 5)

The API no longer runs scans in-process. `POST /scan` enqueues a Celery task onto
Redis; a **separate worker container** runs the scan and writes progress + the
final result to the SQLite scan store on a **shared volume**, which the API reads
back via `GET /scan/{scan_id}`.

```
  POST /scan ─▶ api ──enqueue──▶ Redis ──deliver──▶ worker ──run scan──┐
  GET /scan/{id} ◀── api ◀────── scan_states.db  (shared /data volume) ◀┘
```

Broker/backend are **env-driven** (`CELERY_BROKER_URL`, `CELERY_RESULT_BACKEND`).
With **no** `CELERY_BROKER_URL`, one background thread of the API process runs
the scans, in order. `POST /scan` answers at once either way. Use the broker on a
server: only a separate worker process can be stopped from outside when a scan
hangs.

## Run the stack

```bash
docker compose up --build
```

That builds one image (used by both `api` and `worker`) and starts `redis`, `api`,
and `worker`. The lock is 45 packages with no machine-learning stack. Code-only
rebuilds are fast — dependencies are a cached layer.

This is the **development** stack. For a real deployment, see
[Deploy to a VPS](#deploy-to-a-vps-phase-f) below, which adds TLS, a web tier,
backups, and a rollback.

## Deploy to a VPS (Phase F)

The development stack above has no TLS, no frontend host, and no backup. This
section is the production path: one host, Caddy at the edge, images pulled by
tag so a rollback is a redeploy rather than a rebuild.

Everything the application serves lives on **one origin** — Caddy serves the
built React bundle at `/` and reverse-proxies `/api/*` to the API container. A
same-origin request has no CORS preflight to fail, which is why
`ALLOWED_ORIGINS` can stay unset in production.

### Requirements

- A host with **Docker Engine** and **Docker Compose v2.24 or newer**. The
  overlay uses `!reset` to remove the API's published port; older Compose
  versions reject the file rather than ignoring the tag.
- **Ports 80 and 443 both open.** 80 is required even though only 443 serves
  traffic: Let's Encrypt's HTTP-01 challenge uses it.
- A **DNS A record** pointing at the host, if you want TLS. Without one the
  stack still runs, on plain HTTP, and scans need `PUBLIC_ORIGIN=http://<address>`.

### First deploy

```bash
git clone https://github.com/Pranav-1201/repograde.git
cd repograde
cp .env.example .env
```

Edit `.env` and set at minimum:

| Variable | Why |
|---|---|
| `SITE_ADDRESS` | Your hostname, e.g. `scan.example.com`. A name only, without `https://`. Unset means plain HTTP on `:80`. |
| `PUBLIC_ORIGIN` | Leave it out when `SITE_ADDRESS` is one hostname. Otherwise the address in the browser, such as `http://203.0.113.7`: without it only this machine can start a scan. |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | From [Sign-in with GitHub](#sign-in-with-github). Without them the site works and has no sign-in. |
| `BACKUP_HOST_DIR` | Where snapshots land on the host, e.g. `/var/lib/acra-backups`. |

Then bring it up:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
```

Caddy obtains a certificate on first boot. Nothing else is needed for TLS.

### Sign-in with GitHub

A person has to do this once, in a browser. An OAuth app takes one callback
address, so make one app for the server and another for your own computer.

1. On GitHub: **Settings**, **Developer settings**, **OAuth Apps**, **New OAuth app**.
2. Homepage: the address of the site. Callback:

   | Where | Authorization callback URL |
   |---|---|
   | Server | `https://<host>/api/auth/callback` |
   | Your computer, with `start.bat` | `http://localhost:8080/api/auth/callback` |

3. Generate a client secret. On a server, put the ID and the secret in `.env`, and
   nowhere else. `start.bat` does not read `.env`, so on your computer set both in the
   Command Prompt that starts it:

   ```bat
   set GITHUB_CLIENT_ID=<the ID>
   set GITHUB_CLIENT_SECRET=<the secret>
   start.bat
   ```

4. Start the stack again. `GET /api/health` then says `"sign_in": "on"`.

The app asks for no scope, so GitHub tells people that it reads public data only.
The site stores the GitHub number, the name and the time of the first sign-in. It
does not store GitHub's token. Publish a privacy page before you open sign-in to
other people.

Security events are in the API's log under `etproject.security`: sign-ins, failed
ones, sign-outs, deleted accounts, refused requests and limits that were reached.
They have the client's address and the GitHub number, and never a token.

### Verification checklist

Confirm each of these yourself. None of them is asserted by this repository.

- [ ] `docker compose -f docker-compose.yml -f docker-compose.prod.yml ps`
      shows `api` **healthy**, and `web`, `worker`, `redis`, `backup` running.
- [ ] `curl -fsS https://<host>/api/health` returns JSON containing
      `"sign_in": "on"`, if you set up sign-in.
- [ ] Sign in, start a scan, and find it in "My scans". "This request did not come
      from the site" means that `PUBLIC_ORIGIN` is not the address in the browser.
- [ ] The app loads at `https://<host>/`.
- [ ] The address of a report, `https://<host>/r/<id>`, survives a browser
      refresh (proves Caddy serves the app for it).
- [ ] A scan's live progress updates continuously rather than arriving all at
      once at the end (proves SSE is not being buffered).
- [ ] `curl http://<host>:8000/health` **fails to connect.** Success means the
      API is exposed beside the proxy instead of behind it, which skips the
      `X-Forwarded-For` normalisation the rate limiter depends on.
- [ ] After one `BACKUP_INTERVAL_SECONDS`, `ls $BACKUP_HOST_DIR` contains a
      `scan-*.db`.

### Upgrade

```bash
IMAGE_TAG=<sha> docker compose -f docker-compose.yml -f docker-compose.prod.yml pull
IMAGE_TAG=<sha> docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
```

### Rollback

The same two commands with an earlier commit sha. Both the API and web images
carry the same tag and are published on the same run, so they move together —
rolling back only one would leave a bundle talking to an API it disagrees with.

Available tags are listed under the repository's Packages on GitHub.

An image from before accounts (D49) knows no session. It is open to everybody
unless `API_KEY` is set, so set one before you go back that far.

Images from before the rename are under the old name. For one of those, also set
`IMAGE_REPO=ghcr.io/pranav-1201/ai-code-review-agent` and
`WEB_IMAGE_REPO=ghcr.io/pranav-1201/ai-code-review-agent-web`.

### Restore the scan store

Stop the stack first. `scripts/restore-sqlite.sh` refuses a snapshot that
fails `integrity_check`, and deletes the `-wal`/`-shm` sidecars, which
otherwise get replayed over the restored file and quietly bring the old data
back.

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml down
./scripts/restore-sqlite.sh /var/lib/acra-backups/scan-20260819T000000Z.db
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
```

A snapshot brings back the accounts and reports that people have deleted since it
was made. Delete them again: the log has an `account_deleted` line for each.

### What CI proves, and what it does not

The `deploy-stack` job in `.github/workflows/ci.yml` runs on every push. It
builds both images, renders the merged compose configuration, boots the whole
stack, and drives it through Caddy — asserting that `/api/health` is reachable
(so the `/api` prefix is being stripped), that a known route returns the SPA
shell, that an **unknown** path returns a real 404 whose body is still the
application, that static assets and `/favicon.svg` are served, that the
security headers are present, that port 8000 is **not** published, and that a
backup snapshot is actually written.

So "the images build", "the stack boots", and "the proxy routes correctly" are
gated claims, not assurances.

**Not covered by CI, and genuinely unverified until you deploy:** TLS
certificate issuance, real DNS, and behaviour under load. The CI job runs on
`:80` with no hostname, so it never exercises ACME.

**The CSP is asserted present, not proven non-breaking.** A header check cannot
tell you that a chart rendered or that a popover opened. The Playwright suite
runs against `vite preview`, which does not go through Caddy and therefore has
no CSP at all, so nothing in this repository currently exercises the app *under*
the policy. If something visual breaks after deploying, open the browser console
first: a CSP violation names the directive it blocked. `style-src` already
carries `'unsafe-inline'` because Radix and vaul set inline style attributes,
which is the failure this would otherwise have caused — but `script-src` is
strict deliberately and must stay that way.

### SEO surface

Set `VITE_SITE_URL` **at image build time** (see `.env.example`) once a domain
exists. Until then, `sitemap.xml`, the `robots.txt` sitemap pointer, canonical
links and `og:url` are all omitted on purpose rather than emitted with a
placeholder origin — a crawler acts on whatever URLs it is given, so wrong ones
are worse than absent ones.

The build writes the public pages as HTML, so they can be read without JavaScript.

The list of routes lives in **two** places: `frontend/src/lib/routes.ts` and the
`@pages` and `@spa` matchers in the `Caddyfile`. Caddy cannot import TypeScript, so
this duplication is deliberate; `frontend/src/lib/routes.test.ts` reads the real
Caddyfile and fails if the two diverge. **Adding a page means editing both.**

Once a domain is live: submit `https://<domain>/sitemap.xml` in Google Search
Console, and prefer a DNS TXT record over `VITE_SEARCH_CONSOLE_TOKEN` for
verification — the TXT record survives a rebuild.

To harden HSTS after the domain has been stable on HTTPS for a while, add
`includeSubDomains` (and only then consider `preload`) to the
`Strict-Transport-Security` value in the `Caddyfile`. Both are close to one-way
doors, which is why neither ships by default.

## Free deploy — Oracle Always Free A1 + DuckDNS

The $0 path: the same compose stack as the section above, on an ARM host,
behind a free DuckDNS hostname. Anything that describes a provider console is
**check the console — labels change**; the figures are from Oracle's Always
Free page as read on 2026-09-10.

### What it costs and what it assumes

- **$0.** Oracle requires a card at signup. Secondary sources report a $1
  authorisation that is not charged; Oracle's Always Free page itself does not
  say.
- **The home region is chosen once and is permanent.** A1 capacity varies by
  region, and "out of capacity" when creating an A1 instance is commonly
  reported — if you hit it, retry later.
- **Only images published after Phase M carry `linux/arm64`.** Every earlier
  sha is amd64-only and will not pull on this host.

### 1. Create the instance

- Image: Canonical Ubuntu 24.04 (aarch64).
- Shape: `VM.Standard.A1.Flex`, within the Always Free allowance of
  **2 OCPUs / 12 GB total**.
- Boot volume: the default is fine; Always Free covers **200 GB** of boot and
  block storage combined.
- Networking: assign a public IPv4 address, and add your SSH public key.

### 2. Open ports 80 and 443 — in two places

Both are required. Caddy's certificate challenge arrives on port 80, and
either layer on its own still blocks it.

1. **VCN security list** (console): add ingress rules for TCP 80 and TCP 443
   from `0.0.0.0/0`.
2. **Host firewall** (on the instance):

   ```bash
   sudo iptables -L INPUT -n --line-numbers
   ```

   If a `REJECT` rule is listed, insert ACCEPT rules **above** it, using that
   rule's line number as `<n>`, then persist them:

   ```bash
   sudo iptables -I INPUT <n> -p tcp --dport 80 -m state --state NEW -j ACCEPT
   sudo iptables -I INPUT <n> -p tcp --dport 443 -m state --state NEW -j ACCEPT
   sudo netfilter-persistent save
   ```

### 3. Install Docker

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
```

Log out and back in, then check `docker compose version` reports **v2.24 or
newer** — the production overlay uses `!reset`, which older versions reject.

### 4. Point a DuckDNS name at it

Create `<name>.duckdns.org` at duckdns.org and set its IP to the instance's
public IPv4. Confirm it resolves **before** starting the stack:

```bash
getent hosts <name>.duckdns.org
```

It must print the instance's public IP. A wrong IP makes Caddy's first
certificate attempt fail, and failed attempts count against Let's Encrypt's
rate limit. `duckdns.org` is on the Public Suffix List, so each DuckDNS
subdomain has a rate-limit bucket of its own rather than sharing one with every
other DuckDNS user.

### 5. Configure

```bash
git clone https://github.com/Pranav-1201/repograde.git
cd repograde
cp .env.example .env
sudo mkdir -p /var/lib/acra-backups
```

Set these in `.env`:

| Variable | Value |
|---|---|
| `SITE_ADDRESS` | `<name>.duckdns.org` |
| `BACKUP_HOST_DIR` | `/var/lib/acra-backups` |
| `IMAGE_TAG` | a published multi-arch sha. Pin one rather than using `latest`, so the running version is always known and a rollback is a one-line change. |

Check that a sha carries arm64 before using it — `arm64` must appear among
the architectures listed:

```bash
docker manifest inspect ghcr.io/pranav-1201/repograde:<sha> | grep architecture
```

### 6. Start and verify

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
```

Then work through the verification checklist in the section above against
`https://<name>.duckdns.org`.

### 7. Optional: canonical URLs

Set the repository variable `CONTACT_EMAIL` if the contact page should have an
address. Set the repository variable `SITE_URL` to `https://<name>.duckdns.org`
(Settings, then Secrets and variables, then Actions, then Variables). The next
published web image bakes it into `sitemap.xml`, canonical links and `og:url`.

### 8. Drill the rollback

Note the running sha, then roll back to an **older multi-arch** sha:

```bash
IMAGE_TAG=<older-sha> docker compose -f docker-compose.yml -f docker-compose.prod.yml pull
IMAGE_TAG=<older-sha> docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
curl -fsS https://<name>.duckdns.org/api/health
```

The health check must return 200. Then return to the
newer sha the same way. An amd64-only sha fails to pull here with
`no matching manifest for linux/arm64` — that is the expected error, not a
broken deploy.

### 9. Known risk: idle reclamation

Oracle may reclaim an Always Free instance that, over 7 days, has CPU p95
below 20%, network below 20%, and — on A1 only — memory below 20% (Oracle's
Always Free page). A low-traffic demo can meet all three. Nothing here
engineers around it: watch utilisation for the first week (`free -m`, `top`),
and copy the backup directory off the host from time to time.

## Verification checklist — please confirm on your Docker-capable machine

> Status: the **in-process (eager)** path and a **real out-of-process broker
> round-trip** are verified in-repo (see "Evidence" below). The **docker-compose
> boot is NOT verified by me** — Docker is not installed in the build environment.
> Treat the boxes below as unchecked until you run them.

1. **All three containers up**
   - `docker compose ps` → `redis`, `api`, `worker` all `Up` (redis `healthy`).
2. **Redis reachable**
   - `docker compose exec redis redis-cli ping` → `PONG`.
3. **Worker registered the task and is ready** (worker logs)
   - `docker compose logs worker` shows:
     - `celery@... ready.`
     - the task in the registered list: `. scan.run`
     - (if a scan was interrupted previously) `recovered N interrupted scan(s) from a previous run`
4. **API is serving**
   - `curl http://localhost:8000/` → `{"message":"Repograde API"}`.
5. **Enqueue a scan → worker picks it up out-of-process**
   - `curl -X POST http://localhost:8000/scan -H "Content-Type: application/json" -H "Origin: http://localhost:8080" -H "X-Requested-With: curl" -d '{"repo_path":"https://github.com/pallets/flask.git"}'`
     → returns `{"scan_id":"<uuid>"}` **immediately** (does not block for the scan).
   - `docker compose logs worker` then shows `Task scan.run[...] received` and,
     when finished, `Task scan.run[...] succeeded`.
6. **Status flows back through the shared volume**
   - `curl http://localhost:8000/scan/<uuid>` → status advances
     `queued → cloning → analyzing → finalizing → complete`
     (or `error` with a message). The API reads this from the same
     `scan_states.db` the worker wrote — proving the shared-volume round-trip.

## Environment variables

| Var | api | worker | Purpose |
|-----|-----|--------|---------|
| `CELERY_BROKER_URL` | ✅ | ✅ | Broker. Unset ⇒ eager mode. Compose: `redis://redis:6379/0`. |
| `CELERY_RESULT_BACKEND` | ✅ | ✅ | Optional; scan results persist in SQLite, not here. Compose: `redis://redis:6379/1`. |
| `DATA_DIR` | ✅ | ✅ | Directory for the databases. The image sets `/data`. Unset outside a container ⇒ the per-user data directory (`%LOCALAPPDATA%\repograde`, or `~/.local/share/repograde`). Must be a real environment variable, not a line in `.env`. |
| `SCAN_DB_PATH` | ✅ | ✅ | Overrides the scan store file alone. **Must be the same shared volume path in both** (`/data/scan_states.db`). |
| `PUBLIC_ORIGIN` | ✅ | — | The address people open, such as `https://example.com`. A change must come from it, and with https the cookies are Secure. Compose sets it from `SITE_ADDRESS`. Unset ⇒ this machine only. A malformed value stops the start. |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | ✅ | — | The GitHub app. Sign-in is off until both are set. |
| `ALLOWED_ORIGINS` | ✅ | — | Comma-separated origins that may **read** the API from another page. Default: localhost dev ports. Never `*`, and never with the session cookie. |
| `ALLOWED_GIT_HOSTS` | ✅ | — | Comma-separated cloneable hosts. Setting it **replaces** the defaults (github/gitlab/bitbucket). |
| `RATE_LIMIT_PER_MINUTE` | ✅ | — | Per client, per route. Default 60. |
| `SCANS_PER_DAY` | ✅ | — | New scans per client in 24 hours. Default 50, `0` = no limit. Kept in the scan store, shared by every replica. The client addresses behind it are deleted by the first scan or restart after a day. |
| `MAX_ACTIVE_SCANS` | ✅ | — | Unfinished scans per client. Default 3. |
| `MAX_QUEUED_SCANS` | ✅ | — | Scans that may wait, from everyone. Default 20. Beyond it the answer is 503. |
| `SCAN_TIMEOUT_SECONDS` | ✅ | ✅ | Time one scan may run. Default 600. **Give both the same value**: the API sets the worker's hard limit from it, 60 seconds later. The page gives up after 12 minutes. |
| `ANALYSIS_MAX_WORKERS` | — | ✅ | Processes that parse files. Default: one per core, at most 4. Each takes about 55 MB. |
| `MAX_SCAN_FILES` | — | ✅ | Files reviewed in one repository. Default 2000. A report over the limit says how many files it left out. Without a broker the API runs scans itself and reads it there. |
| `REDIS_URL` | ✅ | — | Shares the rate-limit window across API replicas. **Unset ⇒ per-replica limiting.** Point it at the broker the stack already runs, on its own database: `redis://redis:6379/2`. Worker serves no HTTP, so it needs none. |

Full annotated list, including the frontend and LLM variables: **`.env.example`**.

### Upgrading a root-owned volume

The API and the worker run as uid 10001, not root. A new `scan-data` volume gets
the right owner by itself. A volume created by an image from before this change
belongs to root, and the API and worker do not start: their logs end with
`sqlite3.OperationalError: unable to open database file`. Hand it over once, with
the stack stopped:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml run --rm \
  --no-deps --user root --entrypoint chown api -R app:app /data
```

### Security posture before exposing this to the internet

`POST /scan` runs `git clone` on a caller-supplied URL. That is expensive and
abusable, so before the API is reachable publicly:

1. **Check the limits.** Scanning needs no account. What bounds it is the limits
   per address (`RATE_LIMIT_PER_MINUTE`, `SCANS_PER_DAY`, `MAX_ACTIVE_SCANS`), the
   queue, the git-host allowlist and the disk ceilings. A new cookie resets none of
   them.
2. **Serve it over https.** The session cookie is Secure only then.
3. **Keep the page and the API on one origin.** The cookie and the check of where a
   request comes from depend on it. A page on another origin cannot start a scan.
4. **Keep the reverse proxy in front.** `X-Forwarded-For` is trusted for the
   first hop when identifying clients for rate limiting; that header is
   spoofable if the app is exposed directly.

Repository URLs are validated before any clone: https-only, no embedded
credentials, host must be allowlisted, and literal private/loopback/link-local/
reserved IPs are rejected — which is what keeps `169.254.169.254` (cloud
metadata) and internal hosts out of reach even if the allowlist is widened.

### Dependency pinning

`requirements.lock` is a **pip-compile resolution** of `requirements.txt` — 45
pinned packages including transitives. CI and the Docker image both
install from it (`pip install -r requirements.lock`) so a transitive release
cannot silently change what ships between two builds of the same commit.
`requirements.txt` remains the loose human-edited declaration of intent.

It is deliberately **not** a `pip freeze`. Freezing this project's dev
virtualenv captured 131 packages including `chromadb`, `langchain`, `langgraph`,
`kubernetes` and `onnxruntime` — none declared, none imported — which would have
been baked into the production image. Regeneration command is in the lock header.

`backend/tests/test_dependency_weight.py` fails when a declared package is not
imported by shipped code, or an imported one is not declared.

## Evidence already gathered (in-repo, no Docker)

- **Scans without a broker** — `backend/tests/test_scan_queue.py`: the request
  returns before the scan, one scan runs at a time, limits and lost scans.
- **Eager wiring** — `backend/tests/test_celery.py` (in the default suite): eager
  default without a broker; the task defers to `main.run_scan_pipeline`; worker
  owns zombie recovery; the API skips recovery in broker mode.
- **Real out-of-process dispatch** — `python backend/queue_roundtrip.py` spawns a
  real `celery worker` subprocess against a filesystem broker (no Redis), enqueues
  a task, and confirms it ran in a **different pid**. This is the Docker-free stand-in
  for step 5 above.
  (The script needs `pywin32` on Windows for the filesystem transport; it is a
  dev-only dep for the evidence run and is deliberately **not** in requirements.txt —
  production uses the Redis broker.)

## CI/CD (`.github/workflows/`)

**`ci.yml`** runs on every push to `main` or a `phase-*` branch and on every PR.
Two parallel jobs, running the same four commands that were previously only ever
run by hand on Windows:

| Job | Steps |
|-----|-------|
| `backend` | `pip install -r requirements.lock` → `pytest -q` → `run_benchmark.py --gate` |
| `frontend` | `npm ci` → `npx tsc -b` → `npm run build` |

No environment variables are set, on purpose: every optional integration is off
by default, and `CELERY_BROKER_URL`
unset makes Celery run eagerly in-process — so **CI needs no Redis service**.

There is no `npm test` step yet. `package.json` wires vitest but the frontend has
zero test files, and vitest exits non-zero when it finds none — a red CI that
says nothing. The step lands with the tests (roadmap D/F5).

**`release.yml`** publishes the container image to GHCR. It is a separate
workflow gated on `workflow_run` of CI concluding `success`, because a published
image that never passed the tests is worse than no image — the tag implies it
did. It checks out `workflow_run.head_sha`, not whatever `main` points at when
it fires, so it cannot ship a different commit than the one CI validated.

### Rollback

Every image is tagged twice: the immutable **commit SHA** and `latest`. Rolling
back is re-deploying an explicit sha tag —

```
docker pull ghcr.io/<owner>/<repo>:<sha>
```

— rather than hoping a rebuild reproduces the previous state. Pair it with the
SQLite snapshot for data. The image name is lowercased in the workflow because
GHCR rejects uppercase paths and this repository's owner has capitals.

## Known caveats / deferred hardening

- **Single worker by design.** Zombie recovery reconciles *all* non-terminal scans
  at worker startup, which is only safe with one worker. Multiple workers/replicas
  need heartbeat-scoped recovery instead of reconcile-all. Don't set `deploy.replicas`
  on `worker` without that change.
- **SQLite on a shared volume** is fine on a single host (WAL is enabled), but is
  not a multi-host answer. Postgres is the path if the API and worker ever run on
  different hosts.
- **Rate limiting is in-process unless `REDIS_URL` is set** (S10). Left unset,
  the counter lives in the API container's memory — exactly accurate for the
  single-API-container deployment this compose file describes, and silently
  N × `RATE_LIMIT_PER_MINUTE` if you scale **api** to N replicas, because each
  replica counts only its own traffic. Set `REDIS_URL` to the broker the stack
  already runs and the window moves into Redis, shared by every replica, which
  is the prerequisite for scaling the API.

  Check which one is live rather than assuming: `GET /health` reports
  `"rate_limit": "redis"` or `"in-process"`. It **pings** Redis rather than
  merely checking that a client was constructed, so `in-process` on a
  deployment where you set `REDIS_URL` means Redis is genuinely unreachable.

  If Redis fails, the limiter degrades to the in-process window rather than
  failing open (which would delete the control during an incident) or failing
  closed (which would turn a broker hiccup into a total outage). It logs one
  warning per outage and stops retrying for 30s, so a dead Redis does not add
  a connect timeout to every request. See DECISIONS.md D34.
- **A session cannot be extended, only replaced.** It ends 30 days after the sign-in,
  90 days after the first scan of somebody without an account. The list of an
  anonymous browser is then gone, and its report links still work.
- **Disk ceilings bound the caches, not the whole host.** Phase E added LRU
  eviction across both caches (`MAX_CACHE_MB`) and a clone-size watchdog
  (`MAX_REPO_MB`); see "Operations (Phase E) → Disk ceilings" below for the
  values and how they interact. What remains true is that those ceilings cover
  the *analysis caches* only — the backup directory added in Phase F sits
  outside them and is bounded separately by `BACKUP_KEEP`.

## Operations (Phase E)

### Disk ceilings

Two caches grow as repositories are scanned: a full git clone per distinct
repository URL, and a small JSON prior per repository used for incremental
re-analysis. Both are now bounded.

| Variable | Default | Effect |
|---|---|---|
| `MAX_CACHE_MB` | `5120` | Combined ceiling across both caches. When exceeded, least-recently-scanned repositories are evicted — clone and prior together — at the start of the next scan. |
| `MAX_REPO_MB` | `1024` | Ceiling on a single repository. A clone growing past it is killed mid-flight, the partial tree deleted, and the scan fails with a clear error. Fetches and checkouts of a cached clone are watched too. |
| `MAX_FILE_CACHE_MB` | `512` | Ceiling on the per-file review cache. The oldest entries go first. |
| `MAX_SCANS_PER_REPO` | `10` | Finished scans kept for one repository. |
| `MAX_STORED_SCANS` | `200` | Finished scans kept in total. Older ones are deleted when a scan finishes. |

Eviction runs inline at the start of a scan, not on a timer. An idle
deployment therefore reclaims nothing until the next scan arrives — which is
also the moment it next needs the space. If a host is tight on disk, lower
`MAX_CACHE_MB` rather than adding a cron job.

Eviction is best-effort: if it fails (a directory locked longer than the
delete retry budget), it is logged and the scan proceeds. It is housekeeping,
not part of the scan's contract.

A clone and its prior are always evicted as a pair. An orphaned prior would be
the dangerous direction — the pipeline gates incremental analysis on both
existing, so a prior without its clone falls back to a full scan correctly,
while a clone without its prior would silently stop diffing history.

`MAX_REPO_MB` is the guard against a hostile or accidental giant repository.
The clone timeout is not a substitute: a fast link moves many gigabytes well
inside 300 seconds. A watchdog thread polls the clone directory and kills git
on breach, because git has no native size limit.

### Logs

Containers emit one JSON object per line — the Dockerfile sets
`LOG_FORMAT=json`. Every record carries `timestamp`, `level`, `logger`,
`message`, and `scan_id`, plus `exc_info` when an exception is attached.

`scan_id` is `null` outside a scan, so it is always present and filtering a
whole scan out of an aggregator is a single query. The root logger is
configured, so uvicorn and celery records are included.

| Variable | Default | Effect |
|---|---|---|
| `LOG_LEVEL` | `INFO` | `DEBUG`, `INFO`, `WARNING`, `ERROR`. |
| `LOG_FORMAT` | `text` | `text` or `json`. The Dockerfile overrides this to `json`. |

Set `LOG_FORMAT=text` when tailing a container by hand and you want it
readable.

### Error reporting

Sentry is off unless `SENTRY_DSN` is set — with no DSN configured, nothing is
sent anywhere. To turn it on, set the DSN and optionally `SENTRY_ENVIRONMENT`
(default `development`), then restart the API and the worker.

`SENTRY_TRACES_SAMPLE_RATE` defaults to `0.0`; raise it only if you want
performance tracing and accept the cost.

### No machine-learning stack

Nothing in this service loads a model. The unused retrieval and CodeBERT paths
and their optional lockfile were removed in Phase 3, after they were measured
holding about 440 MB of memory for output that no report contained.
