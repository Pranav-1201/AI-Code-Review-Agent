#!/usr/bin/env python
# ==========================================================
# File: backend/benchmark/run_accuracy.py
# Purpose (Phase 2 / C9): accuracy on real code, judged by other tools.
#
# run_benchmark.py asks whether the detectors still handle the cases we thought
# of. This asks how they do on code nobody here wrote or tuned against, by
# comparing them with established tools on pinned public repositories:
#
#   unused imports     pyflakes
#   unused functions   a list read by hand, corpus/accuracy_unused_functions.json
#   complexity         radon, function by function
#   security           bandit, for the finding types both tools cover
#
# The other tool is a yardstick, not the truth. A disagreement is counted against
# us even when ours is right. An agreement can hide a mistake both tools make:
# vulture was the yardstick for unused functions until reading the "agreed" ones
# showed that most were wrong. Read the agreements too.
#
# These repositories have been looked at, so a good score here shows that nothing
# got worse, not how a new repository would do. The numbers to quote are the ones
# taken before any fix: docs/ACCURACY.md. Add new repositories to get new ones.
#
# The tools live in their own environment, so nothing is added to the project:
#   python -m venv /tmp/tools
#   /tmp/tools/bin/pip install -r backend/benchmark/accuracy-tools.txt
#   python backend/benchmark/run_accuracy.py --tools /tmp/tools/bin/python
#
#   --gate     exit 1 if a number is below corpus/accuracy_floors.json
#   --verbose  list every disagreement
#   --json F   write the numbers to F
# ==========================================================

import argparse
import json
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from backend.app.disk_guard import force_rmtree
from backend.app.paths import cache_dir
from backend.app.services.repo_analyzer import analyze_repository
from backend.benchmark.run_benchmark import CORPUS, findings_from, load_json

CACHE = cache_dir() / "accuracy"   # per user, unlike the shared temp directory
LINE_TOL = 2

# Only the types both tools look for. bandit's asserts, bare excepts and the
# like have no counterpart here and would only measure a difference in scope.
BANDIT_TYPES = {
    "B102": "dangerous_function", "B307": "dangerous_function",
    "B301": "unsafe_deserialization", "B302": "unsafe_deserialization",
    "B506": "unsafe_deserialization",
    "B602": "command_injection", "B605": "command_injection",
    "B608": "sql_injection",
    "B303": "weak_crypto", "B324": "weak_crypto",
}
# Rules that fire on any subprocess call, a fixed `["git", "status"]` included.
# We stay silent on a fixed program on purpose, so these can confirm one of our
# findings but their absence from our report is not a miss.
BANDIT_CONFIRMS_ONLY = {"B603": "command_injection", "B604": "command_injection",
                        "B606": "command_injection", "B607": "command_injection"}


def clone(entry):
    """The repository at exactly its pinned commit."""
    dest = CACHE / f"{entry['name']}-{entry['commit'][:12]}"

    def git(*args):
        return subprocess.run(["git", "-C", str(dest), *args], check=True,
                              capture_output=True, text=True, timeout=300)

    if dest.exists():
        try:
            if git("rev-parse", "HEAD").stdout.strip() == entry["commit"]:
                git("reset", "--quiet", "--hard")
                git("clean", "--quiet", "-ffdx")
                return dest
        except subprocess.CalledProcessError:
            pass
        force_rmtree(dest)   # only ever a directory under CACHE
    dest.mkdir(parents=True)
    git("init", "--quiet")
    git("fetch", "--quiet", "--depth", "1", entry["url"], entry["commit"])
    git("checkout", "--quiet", "FETCH_HEAD")
    return dest


def run_tool(python, repo, files, *args):
    """A tool's stdout over `files`, given relative to `repo`."""
    # -I, because -m would otherwise put `repo` on the import path, and a json.py
    # in a repository being measured would run in place of the real one.
    done = subprocess.run([python, "-I", "-m", *args, *files], cwd=repo, text=True,
                          capture_output=True, encoding="utf-8", errors="replace",
                          timeout=300)
    # These exit non-zero when they find something. A missing module or a crash
    # also exits non-zero, and must not be read as "found nothing".
    if "No module named" in done.stderr or "Traceback (most recent" in done.stderr:
        raise RuntimeError(f"{args[0]}: {done.stderr.strip()[-300:]}")
    return done.stdout


def norm(path):
    path = str(path).replace("\\", "/")
    while path.startswith("./"):   # bandit adds one of its own
        path = path[2:]
    return path


def yardsticks(python, repo, files):
    """What the three other tools say about `files`."""
    with ThreadPoolExecutor(3) as pool:
        flakes, bandit, radon = (f.result() for f in [
            pool.submit(run_tool, python, repo, files, "pyflakes"),
            pool.submit(run_tool, python, repo, files, "bandit", "-q", "-f", "json"),
            # radon counts every assert as a branch. We do not: it would make a
            # plain test function look complex.
            pool.submit(run_tool, python, repo, files, "radon", "cc", "-j", "--no-assert"),
        ])

    imports = set()
    for m in re.finditer(r"^(.+?):\d+:\d+:? (.+) imported but unused", flakes, re.M):
        # pyflakes prints 'a.b as c' for an alias. Ours are named by the source.
        name = m.group(2).strip("'\"").split(" as ")[0]
        imports.add((norm(m.group(1)), name))

    results = json.loads(bandit)["results"]

    def rows(table):
        return {(table[r["test_id"]], norm(r["filename"]), r["line_number"])
                for r in results if r["test_id"] in table}
    security = rows(BANDIT_TYPES), rows(BANDIT_CONFIRMS_ONLY)

    complexity = {}
    for path, blocks in json.loads(radon).items():
        for b in blocks if isinstance(blocks, list) else []:
            if b["type"] in ("function", "method"):
                complexity[(norm(path), b["lineno"])] = b["complexity"]
    return imports, security, complexity


def same_import(ours, theirs):
    """pyflakes names `from a import b` as 'a.b'; we report b."""
    return ours[0] == theirs[0] and (
        ours[1] == theirs[1] or theirs[1].endswith("." + ours[1])
        or ours[1].endswith("." + theirs[1]))


def compare(entry, python):
    repo = clone(entry)
    reports = analyze_repository(str(repo))
    ours = [f for f in reports if f.get("language") == "Python" and f.get("is_code")]
    files = ["./" + norm(f["file_path"]) for f in ours]   # never read as an option
    imports, (security, confirms), complexity = yardsticks(python, repo, files)
    found = findings_from(ours)

    rows = {}   # type -> [agreed, only ours, only theirs]

    def record(kind, agreed, extra, missed):
        rows[kind] = (len(agreed), sorted(extra), sorted(missed))

    # An unused import in __init__.py is a re-export; we never report one.
    mine = {(f.file, f.name) for f in found if f.type == "dead_import"}
    theirs = {i for i in imports if not i[0].endswith("__init__.py")}
    agreed = {m for m in mine if any(same_import(m, t) for t in theirs)}
    record("dead_import", agreed, mine - agreed,
           {t for t in theirs if not any(same_import(m, t) for m in mine)})

    # The list holds the unused functions we know of. What nobody has found is
    # not on it, so recall here only shows whether we stopped finding one.
    unused = {(e["file"], e["name"]) for e in load_json(CORPUS / "accuracy_unused_functions.json")
              if e["repo"] == entry["name"]}
    mine = {(f.file, f.name.split(".")[-1]) for f in found if f.type == "dead_function"}
    record("dead_function", mine & unused, mine - unused, unused - mine)

    kinds = set(BANDIT_TYPES.values())
    mine = {(f.type, f.file, f.line) for f in found if f.type in kinds}

    def near(a, group):
        return any(a[:2] == b[:2] and abs(a[2] - b[2]) <= LINE_TOL for b in group)
    for kind in sorted(kinds):
        a = {m for m in mine if m[0] == kind}
        b = {t for t in security if t[0] == kind}
        if a or b:
            backed = {m for m in a if near(m, b | confirms)}
            record(kind, backed, a - backed,
                   {t for t in b if not near(t, a)})

    # Shell and os.system only (B602, B605). The row above also accepts bandit's
    # rules that fire on any subprocess call, which are easy to agree with.
    a = {m for m in mine if m[0] == "command_injection"}
    b = {t for t in security if t[0] == "command_injection"}
    if a or b:
        record("command_injection_strict", {m for m in a if near(m, b)},
               {m for m in a if not near(m, b)}, {t for t in b if not near(t, a)})

    # Same function, same number? Matched on the line the function starts on.
    same, differ = set(), set()
    for f in ours:
        for m in f.get("complexity_metrics") or []:
            key = (norm(f["file_path"]), m.get("line"))
            if key in complexity:
                value = m["cyclomatic_complexity"]
                (same if value == complexity[key] else differ).add(
                    (*key, m["function"], value, complexity[key]))
    record("complexity", same, differ, set())
    return {"files": len(files), "rows": rows}


def percentages(totals):
    numbers = {}
    for kind, t in sorted(totals.items()):
        right = t["agreed"]
        precision = right / (right + t["wrong"]) if right + t["wrong"] else None
        recall = right / (right + t["missed"]) if right + t["missed"] else None
        if kind == "complexity":
            recall = None   # every function both tools measure is compared
        numbers[kind] = {"precision": precision, "recall": recall, **t}
    return numbers


def below_floor(numbers, floors):
    failures = []
    for kind, metrics in floors.items():
        for metric, floor in metrics.items():
            value = numbers.get(kind, {}).get(metric)
            if value is None or value < floor:   # not measured is not passed
                failures.append(f"{kind} {metric}: {value} is below {floor}")
    return failures


def print_numbers(title, numbers):
    print(f"\n{title}\n{'finding type':24} {'precision':>9} {'recall':>7} {'checked':>8}")
    for kind, n in numbers.items():
        shown = ["n/a" if n[k] is None else f"{n[k]:.3f}" for k in ("precision", "recall")]
        checked = sum(n[k] for k in ("agreed", "wrong", "missed"))
        print(f"{kind:24} {shown[0]:>9} {shown[1]:>7} {checked:8}")


def main():
    ap = argparse.ArgumentParser(description="Accuracy against pyflakes, bandit and radon")
    ap.add_argument("--tools", required=True, help="python of the environment holding the tools")
    ap.add_argument("--gate", action="store_true")
    ap.add_argument("--verbose", action="store_true")
    ap.add_argument("--json")
    ap.add_argument("--only", action="append", metavar="NAME", help="just this repository")
    args = ap.parse_args()
    if args.gate and args.only:
        ap.error("the floors are for the whole sample")

    repos = [r for r in load_json(CORPUS / "accuracy_sample.json")["repos"]
             if not args.only or r["name"] in args.only]
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(clone, repos))

    totals = {}
    for entry in repos:
        result = compare(entry, args.tools)
        print(f"\n{entry['name']} @ {entry['commit'][:12]} "
              f"({entry['kind']}, {result['files']} Python files)")
        for kind, (agreed, extra, missed) in result["rows"].items():
            t = {"agreed": agreed, "wrong": len(extra), "missed": len(missed)}
            if args.verbose:
                for side, items in (("extra", extra), ("missed", missed)):
                    for item in items:
                        print(f"    {side:6} {kind:22} {item}")
            into = totals.setdefault(kind, dict.fromkeys(t, 0))
            for key, count in t.items():
                into[key] += count
            print(f"  {kind:24} agreed {agreed:4}  only ours {len(extra):3}  "
                  f"only theirs {len(missed):3}")

    numbers = percentages(totals)
    print_numbers(f"{len(repos)} repositories", numbers)

    if args.json:
        Path(args.json).write_text(json.dumps(numbers, indent=2), encoding="utf-8")
    if not args.gate:
        return 0

    failures = below_floor(numbers, load_json(CORPUS / "accuracy_floors.json"))
    for line in failures:
        print("FAIL", line)
    print("ACCURACY GATE", "FAILED" if failures else "PASSED")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
