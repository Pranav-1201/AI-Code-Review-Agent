# AI Code Review Agent

A repository analysis platform that scans GitHub repositories and reports on
**code quality, security vulnerabilities, maintainability, and architectural
complexity**.

**What's deterministic vs. what's an LLM (the honest line):**
Every *finding* — security issues and their taint trust boundaries, cyclomatic
complexity, cohesion, dead code, import/call cycles, god objects, layer
violations, dependency CVEs, and the health score — is produced by
**deterministic static analysis** (Python `ast`). The same code always yields
the same findings; no model is in that path.
A **single optional LLM layer** (Anthropic, off unless `ENABLE_ANTHROPIC=true`
and `ANTHROPIC_API_KEY` are set) turns those deterministic findings into a
natural-language *explanation*. It only paraphrases the findings it is given —
it does not detect issues. With the LLM disabled, explanations fall back to a
deterministic template, and every explanation is labeled `llm` or
`deterministic` so you always know which produced it.

---

# Overview

AI Code Review Agent automatically analyzes a repository and generates a detailed review including:

* security risks
* code complexity
* maintainability score
* dependency structure
* duplicate code detection
* architectural insights (god objects, layer violations, import/call cycles)
* deterministic refactoring suggestions, with optional LLM-written explanations

It provides these insights through a **modern interactive dashboard** built with React.

The system is designed to behave like an **automated code reviewer for entire repositories**.

---

# Key Features

## Repository Scanning

Analyze any GitHub repository by providing its URL.

The system automatically:

* clones the repository
* parses the source code
* builds dependency graphs
* performs static analysis
* generates a structured review report

---

## Static Code Analysis

The platform performs multiple static analysis techniques:

* AST-based parsing
* call graph generation
* cyclomatic complexity analysis
* dead code detection
* code smell detection

This allows the system to understand **how the codebase is structured and behaves internally**.

---

## Code Quality Evaluation

Each repository is evaluated using several quality metrics:

* cyclomatic complexity
* maintainability indicators
* code smell detection
* structural issues

The system aggregates these metrics into a **repository health score**.

---

## Security Analysis

The platform scans for unsafe programming patterns such as:

* dangerous function usage
* insecure subprocess calls
* unsafe evaluation patterns
* risky system operations

This helps detect **potential vulnerabilities early in development**.

---

## Dependency Analysis

The system analyzes how files depend on each other.

It builds a **repository dependency graph** that helps identify:

* tightly coupled modules
* architectural bottlenecks
* highly dependent files

---

## Duplicate Code Detection

Detects similar code patterns across files.

Helps identify:

* repeated logic
* refactoring opportunities
* maintainability risks.

---

## Code Insights

Two clearly separated layers:

* **Deterministic (always on):** refactoring transforms (docstring/type-hint
  insertion, diff patches) and improvement suggestions are rule-based — produced
  by the `HeuristicRefactorEngine` from static-analysis metrics. No model.
* **LLM explanation (optional, Anthropic):** when `ENABLE_ANTHROPIC=true` and a
  key are set, the `ExplanationEngine` turns the deterministic findings into a
  plain-language explanation of **why a problem exists and how to fix it**,
  grounded strictly in those findings (it is instructed not to invent issues).
  Off by default; falls back to a deterministic explanation and labels its
  output `llm` vs `deterministic`. A junior/senior depth toggle controls tone.

---

## Pull Request Analysis (Architecture Ready)

The system includes a **PR review engine** which can be extended to analyze pull requests and code changes.

---

## The Report

Every scan has an address of its own, `/r/<id>`, that works after a reload and
for anyone you send it to. The page has five sections:

* **Summary**: the health score with its four parts, what changed since the
  previous scan, and where to start
* **Findings**: every finding, grouped by kind, with a filter and a link to the
  line at the scanned commit
* **Files**: one file at a time, with its findings, code and suggested edits
* **Dependencies**: versions and known vulnerabilities
* **Structure**: the most complex files, the most imported modules, duplicates

A report can be printed or saved as JSON. `/repo/<host>/<path>` always opens the
newest report of a repository, and a badge for the README shows its score:

```
[![code health](https://<host>/api/badge/github.com/<owner>/<name>.svg)](https://<host>/repo/github.com/<owner>/<name>)
```

Two example reports of real scans, `/example/click` and `/example/express`, open
without starting a scan.

---

# System Architecture

```
User
↓
React Frontend
↓
FastAPI Backend
↓
Repository Scanner
│
├── Static Analysis Engine
│   ├── AST Parser
│   ├── Call Graph Builder
│   ├── Complexity Analyzer
│   └── Dead Code Detector
│
├── Repository Intelligence
│   ├── Dependency Analyzer
│   ├── Duplicate Detector
│   └── Security Analyzer
│
├── Heuristic Refactor Engine   (deterministic transforms + suggestions)
│
├── Explanation Engine          (optional Anthropic LLM, gated; grounded)
│
↓
Repository Review Engine    (assembles the report)
↓
Report page
```

---

# Tech Stack

## Backend

* Python
* FastAPI
* AST-based static analysis
* SQLite database

## Frontend

* React
* TypeScript
* Vite
* TailwindCSS

## Analysis

* Python `ast` and tree-sitter, deterministic
* Anthropic API for prose explanations only, off by default

---

# Project Structure

```
AI-Code-Review-Agent
│
├── backend
│   ├── app
│   │   ├── analysis
│   │   │   ├── complexity_analyzer.py
│   │   │   ├── dependency_analyzer.py
│   │   │   ├── duplicate_detector.py
│   │   │   ├── dead_code_detector.py
│   │   │   └── heuristic_refactor_engine.py
│   │   │
│   │   ├── services
│   │   │   ├── repo_analyzer.py
│   │   │   ├── security_analyzer.py
│   │   │   ├── scan_manager.py
│   │   │   └── repository_review_engine.py
│   │   │
│   │   └── routes
│
├── frontend
│   ├── src
│   │   ├── components
│   │   ├── pages
│   │   └── lib
│
├── main.py
├── requirements.txt
└── README.md
```

---

# Running the Project Locally

## 1. Clone the Repository

```
git clone https://github.com/Pranav-1201/AI-Code-Review-Agent.git
cd AI-Code-Review-Agent
```

---

# Backend Setup

## Create Virtual Environment

```
python -m venv venv
```

Activate it:

Windows

```
venv\Scripts\activate
```

Mac/Linux

```
source venv/bin/activate
```

---

## Install Dependencies

```
pip install -r requirements.txt
```

---

## Run Backend Server

```
uvicorn main:app --reload
```

Backend runs on:

```
http://localhost:8000
```

---

# Frontend Setup

Open a new terminal.

```
cd frontend
npm install
```

Start the frontend:

```
npm run dev
```

Frontend runs on:

```
http://localhost:5173
```

---

# Using the System

1. Open the app in your browser
2. Enter a GitHub repository URL
3. Start a scan
4. Read the report, or share its address

The system will generate:

* repository metrics
* security reports
* dependency graphs
* duplicate detection
* suggested edits

---

# Future Improvements

Planned enhancements include:

* GitHub OAuth integration
* pull request analysis
* automated refactoring
* CI/CD integration
* IDE plugins
* advanced vulnerability detection

---

# Educational Value

This project demonstrates:

* static code analysis techniques
* AI-assisted code review
* repository architecture analysis
* full-stack AI tooling
* modern developer dashboards

---

# License

MIT. See [LICENSE](LICENSE).

To report a security problem, see [SECURITY.md](SECURITY.md).
