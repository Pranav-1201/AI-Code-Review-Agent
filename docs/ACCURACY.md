# How accurate the findings are

Measured 2026-12-23 on 14 public Python repositories (1,966 files) at pinned
commits, against tools other people wrote. Reproduce it with
`backend/benchmark/run_accuracy.py`; the list is
`backend/benchmark/corpus/accuracy_sample.json`.

## The numbers

**First contact** is the one to quote. It is the analyzer as it stood before
any of these repositories had been looked at (commit `9af137b`). **Now** is
after fixing what that showed, so it says what the tool does on these
repositories and is flattering about any other.

| Finding | Compared with | First contact: precision | recall | Now: precision | recall |
|---|---|---|---|---|---|
| Unused import | pyflakes 4.1.0 | 0.904 | 0.888 | 1.000 | 0.870 |
| Unused function | vulture 2.16 | 0.919 | not measured | 1.000 | not measured |
| Command injection | bandit 1.9.4 | 0.980 | 0.980 | 0.981 | 0.981 |
| Unsafe deserialization | bandit | 0.989 | 0.979 | 1.000 | 1.000 |
| Weak hash | bandit | 0.739 | 0.895 | 0.826 | 1.000 |
| `eval`, `exec`, `compile` | bandit | 0.818 | 1.000 | 0.818 | 1.000 |
| Function complexity, exact match | radon 6.0.1 | not measured | | 0.981 | |

Some rows are small: 23 weak hashes and 11 uses of `eval` and friends. One
finding moves those by 4 and 9 points.

## How to read them

- The other tool is a yardstick, not the truth. Every disagreement counts
  against Repograde, including ones where it is arguably right: four of the
  weak-hash "errors" are httpx naming `hashlib.md5` in a table for HTTP Digest
  without calling it, and bandit has no rule for `compile()`.
- Unused functions have no recall figure. In a library vulture reports every
  public function nobody calls, and Repograde deliberately does not.
- Bandit reports every `subprocess` call, fixed programs included. Repograde
  stays silent on those on purpose, so they are not counted as misses.
- Complexity leaves out `assert`, which radon counts as a branch by default.
- Severity is not measured, and neither are JavaScript and TypeScript,
  dependency advisories, or the taint analysis across functions.

## Known misses

- An import inside a function is judged by name over the whole file, so it is
  missed when the same name is used elsewhere in the file.
- `from x import *` is never reported.
- When both branches of an `if` or a `try` import the same name, it is taken to
  be a compatibility import and not reported, even if nothing uses it.

## Getting a new honest number

Add repositories nobody has looked at to the sample and run with `--only` for
each, **before** changing any detector. Record that result here. Then fix what
it shows and raise the floors in `accuracy_floors.json`.
