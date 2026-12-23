# Benchmark corpus (Phase 6 / Chunk 5)

Precision/recall **per finding type**, run on every release, for the ET Code
Analyzer's **deterministic** finding engines only — the security analyzer,
dead-code detector, complexity analyzer (Python AST + tree-sitter JS/TS), and
interprocedural taint. The LLM explanation layer is deliberately excluded: its
output is not reproducible and therefore cannot gate a release.

## Two corpora, two roles

| Corpus | Location | Role | Gates CI? |
|--------|----------|------|-----------|
| **Fixtures** | `corpus/fixtures/` | curated repos with planted, exactly-known ground truth **and decoys** (things that look flaggable but must not be) | **YES** — hard gate |
| **Real repos** | `corpus/real_repos.json` | pinned public repos, spot-labelled on a hand-verified subset | No — report-only |

A benchmark that measured recall alone would rank a tool that flags *everything*
as perfect. Every fixture therefore carries **decoys** so precision (false
positives) is measured alongside recall.

### Real repos (pinned)
- **flask 3.0.3** (`c12a5d8…`) — *clean anchor*: well-engineered code; the
  question is whether the tool cries wolf on legitimate framework primitives.
- **bottle 0.13.2** (`ab49e0c…`) — *organic-mess anchor*: real high-complexity
  code whose template engine authentically uses `compile`/`eval` on template
  source. The precision probe: does the tool flag those legitimate uses?

Real repos are **report-only**: a pinned clone is a network dependency and must
never fail CI over something outside this project's control. Their numbers are
printed in their own prominent section because that is the figure a reviewer
reads.

## Running

```
python backend/benchmark/run_benchmark.py            # fixtures + real, full report
python backend/benchmark/run_benchmark.py --gate     # fixtures gate: non-zero exit on regression
python backend/benchmark/run_benchmark.py --no-real  # skip the network clone
python backend/benchmark/run_benchmark.py --dump      # raw findings per repo
```

`backend/tests/test_benchmark.py` runs the fixture gate offline inside the normal
`pytest` suite, so the release bar is enforced automatically.

## What the corpus surfaced (honest, tracked — not hidden behind 1.0s)

The fixture baselines in `thresholds.json` are the analyzer's **actual** measured
numbers, so sub-1.0 values encode real, documented behaviour rather than being
padded to look perfect:

- ~~**`unsafe_deserialization` recall 0.33**~~ — **FIXED in Phase C, now 1.00.**
  The detector matched only the plural `loads`, so `pickle.load` and `yaml.load`
  walked past it (fixture F3); the yaml arm was additionally unreachable, since
  PyYAML has no `yaml.loads`. Both sinks are now caught, `yaml.load` with an
  explicitly safe `Loader=` is not flagged, and the floor was raised 0.33 → 1.00.
  Note what the old floor was doing: set *at* the defect, it made the gate ratify
  the bug rather than catch it. A floor must be raised as soon as a defect is
  fixed, or it silently licenses the regression coming back.
- **`command_injection` precision 0.67** — a safe `subprocess.run([...], shell=False)`
  is still emitted (Low severity) as a Command Injection finding (fixture F2).
- ~~**`dead_function` precision 0.67**~~ — **FIXED in Phase C, now 1.00.** A
  function reachable only via the `if __name__ == "__main__"` entrypoint was
  flagged dead (fixture F6). The call graph resolved calls only inside function
  bodies, so *all* import-time code was invisible to it — the `__main__` block,
  module-level registration, class-body assignments. Import-time code is now
  attributed to a synthetic `<module>` caller, and the floor was raised
  0.66 → 1.00. Worth noting how broad the underlying gap was: it would have
  reported the entrypoint of essentially every CLI ever written as dead code.

On the real repos the same shape shows at scale: **recall 1.00** (every
hand-labelled real issue — bottle's `pickle.loads` on cookie data, the genuinely
complex functions in both repos — is caught) with **precision 0.60** (TP 6, FP 4),
improved from 0.46 in Phase C. That precision gap is the corpus's most useful
signal.

The Phase C gain came from a distinction worth stating plainly: three of the
seven false positives were cases the analyzer had **already decided were safe**
and reported anyway — `sessions.py:285` was emitted with the description
"SHA-1 in HMAC context — computationally secure for message signing". A findings
list that contains an entry saying "this is secure" is a false positive by
construction, so cleared findings are no longer emitted (see
`detect_security_issues(..., include_benign=True)` to inspect them).

Doing that immediately exposed a second, older defect the gate caught within one
run: the "framework context" heuristic that produces the `[Intentional Pattern]`
framing matched `app.py`, `__init__.py`, `factory`, `loader`, `runner` and
`commands` — some of the most common names in Python. While cleared findings
were still emitted at low severity this only cost precision; the moment they
stopped being emitted it became a silent **false negative**, and
`dangerous_function` fixture recall fell 1.00 → 0.00. The list is now narrowed to
`cli.py` and `config.py`. This is the corpus paying for itself: a
precision-motivated change that would have quietly blinded the analyzer to
`eval()` in any file named `app.py` was caught before it shipped.

The remaining 4 false positives are genuinely ambiguous rather than clearly
wrong — bottle's `SimpleTemplate` compiling and executing its own template
source, its py2/3 compat shim, and `sha1` used as an ETag validator. A reviewer
would reasonably want to see those, so they are left in.

## Adding to the corpus
1. Add a fixture repo under `corpus/fixtures/<name>/` with planted issues + decoys.
2. Run `--dump` to see what the analyzer actually reports.
3. Author the fixture's entry in `corpus/labels.json` (`expected` + `decoys`) from
   that output — every finding is either a labelled expected issue or a genuine
   false positive; never pad labels to force a passing number.
4. Set/adjust `thresholds.json` to the new measured baseline.

A detector fix starts here: add the fixture first and watch the gate fail.
F10 to F12 (Phase 2) cover package imports, library functions and import forms.

## Accuracy on real code

`run_accuracy.py` checks the analyzer against pyflakes, bandit, radon and a list
read by hand on 14 pinned public repositories and fails below `corpus/accuracy_floors.json`.
The results, and how to read them, are in `docs/ACCURACY.md`. The tools need an
environment of their own; the header of the script has the commands.
