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
| Unused function | read by hand | **0.097** | see below | 0.833 | see below |
| Command injection, any `subprocess` rule | bandit 1.9.4 | 0.980 | 0.980 | 0.981 | 0.981 |
| Command injection, shell rules only | bandit | 0.160 | 0.889 | 0.151 | 0.889 |
| Unsafe deserialization | bandit | 0.989 | 0.979 | 1.000 | 1.000 |
| Weak hash | bandit | 0.739 | 0.895 | 0.826 | 1.000 |
| `eval`, `exec`, `compile` | bandit | 0.818 | 1.000 | 0.818 | 1.000 |
| Function complexity, exact match | radon 6.0.1 | not measured | | 0.981 | |

Some rows are small: 23 weak hashes, 11 uses of `eval` and friends, and 6
unused functions. One finding moves those by 4, 9 and 17 points.

**Unused functions were nearly all wrong at first contact: 6 of 62 were really
unused.** The rest are called by a framework: Alembic migrations, Django
settings, URL converters, task queues. The first version of this page said
0.919, because it was checked against vulture, which makes the same mistake.

## How to read them

- The other tool is a yardstick, not the truth. A disagreement counts against
  Repograde even where it is arguably right: four of the weak-hash "errors" are
  httpx naming `hashlib.md5` in a table for HTTP Digest without calling it, and
  bandit has no rule for `compile()`. An agreement can also be a mistake both
  tools make. Only the unused-function results were all read by hand.
- **Command injection has two rows because the first is easy to score well on.**
  Bandit has rules that fire on any `subprocess` call (B603, B604, B606, B607).
  The first row accepts them as confirmation and does not count their other hits
  as misses, since Repograde stays silent on fixed programs on purpose. That way
  of scoring was chosen after seeing first results. The second row accepts only
  the rules for a shell (B602, B605). The gap is calls without a shell, which
  Repograde reports as Low.
- Unused imports in `__init__.py` are left out of the comparison, because
  Repograde never reports them.
- Unused functions: the list holds the 6 known ones, so its recall (1.000 at
  first contact, 0.833 now) only shows whether a known one is still found.
- Complexity leaves out `assert`, which radon counts as a branch by default.
- Severity is not measured, and neither are JavaScript and TypeScript,
  dependency advisories, or the taint analysis across functions.

## Known misses

- An unused function is not reported when its name also appears as a string, its
  class is passed to a call, or a decorator from another package wraps it.
- An import inside a function is judged by name over the whole file, so it is
  missed when the same name is used elsewhere in the file.
- `from x import *` is never reported.
- When both branches of an `if` or a `try` import the same name, it is taken to
  be a compatibility import and not reported, even if nothing uses it.

## Getting a new honest number

Add repositories nobody has looked at to the sample and run with `--only` for
each, **before** changing any detector. Record that result here. Then fix what
it shows and raise the floors in `accuracy_floors.json`.
