# Repograde

A report card for a public Git repository. Paste an address, and get one page
that says what to fix first, with a link you can share.

![The report of pallets/click](docs/report.png)

- **Security, unused code, complexity and documentation** for Python.
- **Complexity and known vulnerabilities in npm packages** for JavaScript and
  TypeScript. Java, C and C++ files are only listed and compared with each other.
- **A permanent link per scan**, and a badge for your README.
- **Fixed rules, no AI.** The same code gives the same findings each time. Only the
  list of known vulnerabilities changes. The repository's code is read and never run.

## How often it is wrong

We publish that. On 14 Python repositories it had never seen, 90% of its unused
imports were right, and only 10% of its unused functions. The second one led to a
rewrite. [docs/ACCURACY.md](docs/ACCURACY.md) has every number, and the command that
repeats the measurement.

What it cannot do:

- It has no security checks for languages other than Python.
- It knows patterns, not what your program is meant to do. A clean report does not
  prove that code is safe.
- It scans public repositories on GitHub, GitLab and Bitbucket, up to 2,000 files.

## Run it

You need Python 3.11, Node 20 or newer, and Git.

```bash
git clone https://github.com/Pranav-1201/AI-Code-Review-Agent.git repograde
cd repograde

python -m venv venv
venv/bin/pip install -r requirements.lock      # Windows: venv\Scripts\pip
venv/bin/uvicorn main:app --port 8000          # Windows: venv\Scripts\uvicorn
```

In a second terminal:

```bash
cd repograde/frontend
npm ci
npm run dev
```

Open http://localhost:8080. The page must be on that port, because the API refuses
a scan from an address it does not know. On Windows, `start.bat` does all of this
after the first installation.

To put it on a server, with https, backups and sign-in, see
[DEPLOYMENT.md](DEPLOYMENT.md).

## The badge

```markdown
[![code health](https://<host>/api/badge/github.com/<owner>/<name>.svg)](https://<host>/repo/github.com/<owner>/<name>)
```

It shows the score of the newest scan, and leads to its report.

## How it is built

A React page talks to a FastAPI service. A scan waits in a queue, and one worker
clones the repository, parses each file and writes the report to SQLite. A second
scan of a repository reads only the files that changed.

| Read | To find out |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | what the parts are |
| [docs/FLOW.md](docs/FLOW.md) | what happens during a scan |
| [docs/DECISIONS.md](docs/DECISIONS.md) | why it is the way it is |
| [docs/TEST_CHECKLIST.md](docs/TEST_CHECKLIST.md) | how to test a change |

There is an optional step that lets a language model reword an explanation. It is
off, and it cannot add a finding.

## Licence

MIT, see [LICENSE](LICENSE). To report a security problem, see
[SECURITY.md](SECURITY.md).
