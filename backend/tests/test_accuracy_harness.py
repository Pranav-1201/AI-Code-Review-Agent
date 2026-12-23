"""The accuracy harness must not be able to pass by measuring nothing."""

import json

import pytest

from backend.benchmark.run_accuracy import CORPUS, below_floor, percentages, run_tool, same_import


def test_a_type_that_was_not_measured_fails_the_gate():
    floors = {"dead_import": {"precision": 0.9}}
    assert below_floor({}, floors)
    assert below_floor(percentages({"dead_import": {"agreed": 0, "wrong": 0, "missed": 0}}), floors)
    assert not below_floor(percentages({"dead_import": {"agreed": 9, "wrong": 1, "missed": 5}}), floors)


def test_a_missing_tool_is_an_error_not_an_empty_result(tmp_path):
    import sys
    with pytest.raises(RuntimeError):
        run_tool(sys.executable, tmp_path, [], "no_such_tool_here")


def test_a_module_in_the_scanned_repository_is_not_run(tmp_path):
    import sys
    (tmp_path / "json.py").write_text("raise SystemExit('ran the repository')\n")
    (tmp_path / "ok.json").write_text("{}")
    assert run_tool(sys.executable, tmp_path, ["ok.json"], "json.tool").strip() == "{}"


def test_imports_match_across_naming_styles():
    assert same_import(("a.py", "b"), ("a.py", "m.b"))
    assert not same_import(("a.py", "b"), ("c.py", "m.b"))
    assert not same_import(("a.py", "b"), ("a.py", "m.bb"))


def test_every_repository_is_pinned_to_a_full_commit():
    repos = json.loads((CORPUS / "accuracy_sample.json").read_text(encoding="utf-8"))["repos"]
    assert len(repos) >= 14
    assert all(len(r["commit"]) == 40 for r in repos)
