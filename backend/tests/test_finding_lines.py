"""Every finding about one place in a file names the line of that place."""

import pytest

from backend.app.analysis.taint_analyzer import InterProcFinding
from backend.app.services import repository_review_engine as engine
from backend.app.services.repo_analyzer import analyze_repository

PYTHON = '''import os


def small(a):
    return a


def worst(target):
''' + "".join(f"    if target == {n}:\n        return {n}\n" for n in range(12)) + '''

def loops(rows):
    for row in rows:
        for cell in row:
            small(cell)


def first(name):
    os.system("ls " + name)


def second(name):
    os.system("ls " + name)
'''

JAVASCRIPT = '''const x = 1;

function pairs(rows) {
  for (const a of rows) {
    for (const b of a) { use(b); }
  }
}
'''


@pytest.fixture
def review(tmp_path, monkeypatch):
    monkeypatch.setattr(engine._cache_manager, "get", lambda *a, **k: None)
    monkeypatch.setattr(engine._cache_manager, "set", lambda *a, **k: None)

    def run(name, code):
        (tmp_path / name).write_text(code, encoding="utf-8")
        report = engine.RepositoryReviewEngine().review_repository(
            str(tmp_path), analyze_repository(str(tmp_path)))
        return report, next(f for f in report["file_reports"] if f["file_path"] == name)
    return run


def _line(code, text, nth=1):
    return [n for n, line in enumerate(code.split("\n"), 1) if text in line][nth - 1]


def test_complexity_and_loops_name_the_function(review):
    _, file = review("tool.py", PYTHON)
    lines = {i["message"].split(" ")[0]: i.get("line") for i in file["issues"] if i["type"] != "security"}
    assert lines["High"] == _line(PYTHON, "def worst")
    assert lines["Nested"] == _line(PYTHON, "def loops")


def test_javascript_functions_too(review):
    _, file = review("pairs.js", JAVASCRIPT)
    assert [i["line"] for i in file["issues"] if i["type"] == "performance"] == [3]


def test_the_same_weakness_in_two_places_is_two_findings(review):
    report, file = review("tool.py", PYTHON)
    expected = [_line(PYTHON, "os.system", 1), _line(PYTHON, "os.system", 2)]
    assert sorted(i["line"] for i in file["issues"] if i["type"] == "security") == expected
    assert sorted(s["line"] for s in file["security_risks"]) == expected
    # The health score weighs kinds of problems in a file, not places.
    assert report["repository_summary"]["total_security_issues"] == 1


def test_an_unguarded_script_names_the_call():
    from backend.app.services.llm_service import _heuristic_analysis
    code = "import app\n\n\napp.run()\n"
    found = _heuristic_analysis(code, {}, "tool.py", file_role="script")
    assert [i["line"] for i in found if i["type"] == "style"] == [4]


def test_a_call_chain_raises_only_the_line_it_reaches(monkeypatch):
    text = "os.system() with a built string"
    result = {
        "file_path": "a.py", "content": "x\n" * 9,
        "security_risks": [{"line": 2, "description": text}, {"line": 5, "description": text}],
        "issues": [{"type": "security", "message": text, "severity": "high", "line": n} for n in (2, 5)],
    }
    monkeypatch.setattr(engine, "propagate_interprocedural_taint", lambda sources: [InterProcFinding(
        file="a.py", line=5, sink_name="os.system", category="command", source_kind="web",
        callee="f", trust_boundary="untrusted_input", confidence=0.9)])
    engine.apply_interprocedural_taint([result])
    assert [i["severity"] for i in result["issues"]] == ["high", "critical"]


def test_module_names_survive_markdown(review):
    _, file = review("tool.py", "from __future__ import annotations\n" + PYTHON)
    assert "`__future__`" in file["explanation"]
