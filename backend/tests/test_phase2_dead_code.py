"""Phase 2 / C1 to C3: findings a real library scan proved false.

The benchmark fixtures f10 and f11 hold the ground truth. These cover what a
fixture cannot: how a repository is recognised as a library, how a finding is
worded, and that an old analyzer's results are not served after an upgrade.
"""

import json

import pytest

from backend.app.analysis.dead_code_detector import DeadCodeDetector
from backend.app.services import incremental
from backend.app.services.repo_analyzer import analyze_repository, is_installable_package


def _write(root, files):
    for name, text in files.items():
        target = root / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8")
    return root


def _dead(root):
    return {
        name
        for f in analyze_repository(str(root))
        for name in f["dead_code"].get("unused_functions", [])
    }


@pytest.mark.parametrize("files, expected", [
    ({"pyproject.toml": '[project]\nname = "x"\n[build-system]\nrequires = ["hatchling"]\n'}, True),
    ({"pyproject.toml": '[tool.poetry]\nname = "x"\n[build-system]\nrequires = ["poetry-core"]\n'}, True),
    ({"setup.py": "from setuptools import setup\nsetup(name='x')\n"}, True),
    ({"setup.cfg": "[metadata]\nname = x\n"}, True),
    # An application that only configures its tools is not a library.
    ({"pyproject.toml": "[tool.ruff]\nline-length = 100\n"}, False),
    ({"pyproject.toml": '[project]\nname = "app"\ndependencies = []\n'}, False),
    ({"setup.cfg": "[flake8]\nmax-line-length = 100\n"}, False),
    ({"pyproject.toml": "this is [not toml"}, False),
    # A stranger wrote this file. None of these may stop the scan.
    ({"pyproject.toml": "tool = 3\nproject = 1\n"}, False),
    ({"pyproject.toml": "x = " + "[" * 5000 + "]" * 5000}, False),
    ({"pyproject.toml": '[project]\nname = "x"\n[build-system]\n#' + "x" * 1_100_000}, False),
    ({"setup.cfg": "no section header\n"}, False),
    ({}, False),
])
def test_installable_package_detection(tmp_path, files, expected):
    assert is_installable_package(_write(tmp_path, files)) is expected


def test_public_function_is_still_reported_in_an_application(tmp_path):
    root = _write(tmp_path, {"app.py": "def orphan():\n    return 1\n"})
    assert _dead(root) == {"orphan"}


def test_unused_import_in_init_is_not_reported():
    code = "from pkg.core import Engine\n"
    detect = DeadCodeDetector().analyze
    assert detect(code, "pkg/__init__.py")["unused_imports"] == []
    assert detect(code, "pkg/core.py")["unused_imports"] == ["pkg.core.Engine"]


def test_prior_results_from_another_analyzer_version_are_ignored(tmp_path, monkeypatch):
    monkeypatch.setattr(incremental, "CACHE_DIR", str(tmp_path))
    incremental.save_prior("repo", "abc", [{"file_path": "a.py"}])
    assert incremental.load_prior("repo")["sha"] == "abc"

    stored = next(tmp_path.glob("*.json"))
    data = json.loads(stored.read_text(encoding="utf-8"))
    data["analyzer"] = "older"
    stored.write_text(json.dumps(data), encoding="utf-8")
    assert incremental.load_prior("repo") is None

    # What every store written before this change looks like.
    del data["analyzer"]
    stored.write_text(json.dumps(data), encoding="utf-8")
    assert incremental.load_prior("repo") is None


def test_dead_function_wording_claims_only_what_was_checked(tmp_path):
    from backend.app.services.repository_review_engine import RepositoryReviewEngine

    root = _write(tmp_path, {"app.py": "def orphan():\n    return 1\n"})
    report = RepositoryReviewEngine().review_repository(
        str(root), analyze_repository(str(root)))
    messages = [i["message"] for i in report["issues"] if i["type"] == "dead_function"]
    assert messages == ["Function `orphan` is not referenced inside this repository"]
