"""Phase 2 / C1 to C3: findings a real library scan proved false.

The benchmark fixtures f10 and f11 hold the ground truth. These cover what a
fixture cannot: how a repository is recognised as a library, how a finding is
worded, and that an old analyzer's results are not served after an upgrade.
"""

import json
import time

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


# ---------------------------------------------------------- found by the accuracy
# harness on repositories the detectors were not tuned on

def test_a_function_imported_under_another_name_is_alive():
    dead = DeadCodeDetector().detect_repository_dead_functions({
        "pkg/i18n.py": "def _gettext(m):\n    return m\ndef _unused(m):\n    return m\n",
        "pkg/size.py": "from .i18n import _gettext as _\ndef show():\n    return _('x')\n",
    }, public_api=True)
    assert [d["name"] if isinstance(d, dict) else d for v in dead.values() for d in v] == ["_unused"]


SHIM = """
try:
    from functools import cached_property
    import json
except ImportError:
    class cached_property:
        pass
"""


@pytest.mark.parametrize("code", [
    # `del` needs the name to exist, so the import cannot be removed.
    "try:\n    from ssl import SSLContext\n    del SSLContext\n    OK = True\nexcept ImportError:\n    OK = False\n",
    "from typing import Any, Callable, TypeAlias\nfrom m import Response\n"
    "Hook: TypeAlias = Callable[['Response'], Any]\n",
    "from typing import Union\nfrom m import URL\nURLTypes = Union['URL', str]\n",
    "import sys\nif sys.version_info >= (3, 11):\n    import tomllib\nelse:\n    import tomli as tomllib\n",
])
def test_other_uses_seen_in_real_code(code):
    assert DeadCodeDetector().analyze(code, file_path="m.py")["unused_imports"] == []


@pytest.mark.parametrize("code", [
    # A long quoted type, reachable through 80 nested holders.
    "x: " + "Optional[" * 80 + "'" + "a|" * 60000 + "a'" + "]" * 80 + "\n",
    # A long try body, compared once and not once for each handler.
    "try:\n" + "    import a\n" * 9000 + "except ImportError:\n    pass\n" * 9000,
], ids=["nested types", "many handlers"])
def test_hostile_source_does_not_multiply_the_work(code):
    start = time.perf_counter()
    DeadCodeDetector().analyze(code, file_path="m.py")
    assert time.perf_counter() - start < 5


def _dead_in(sources):
    found = DeadCodeDetector().detect_repository_dead_functions(sources)
    return sorted(d["name"] if isinstance(d, dict) else d for v in found.values() for d in v)


@pytest.mark.parametrize("sources, dead", [
    # Alembic calls both by name; the file is known by its revision markers.
    ({"m/v1.py": "revision = 'a'\ndown_revision = None\ndef upgrade(): pass\ndef downgrade(): pass\ndef other(): pass\n"}, ["other"]),
    ({"app/ver.py": "def upgrade(): pass\n"}, ["upgrade"]),
    # Django and task queues find these through a string.
    ({"s.py": "TEMPLATES = ['shop.context.branding']\n", "shop/context.py": "def branding(r): pass\ndef other(r): pass\n"}, ["other"]),
    ({"r.py": "launch('export_posts')\n", "tasks.py": "def export_posts(): pass\n"}, []),
    ({"s.py": "BACKENDS = ['auth.Profile']\n",
      "auth.py": "class Basic:\n    def get_user(self): pass\nclass Profile(Basic):\n    def authenticate(self): pass\nclass Other:\n    def lost(self): pass\n"}, ["lost"]),
    # A sentence that contains the word is not a reference to it.
    ({"a.py": "print('please branding this')\ndef branding(): pass\n"}, ["branding"]),
    ({"a.py": "def branding():\n    'branding'\n"}, ["branding"]),
    # Registered by a decorator, or as a class, that comes from elsewhere.
    ({"a.py": "from django.core.checks import register\n@register()\ndef check(x): pass\n"}, []),
    ({"a.py": "from functools import lru_cache\n@lru_cache()\ndef lost(x): pass\n"}, ["lost"]),
    ({"a.py": "from django.urls import register_converter\nclass Q:\n    def to_url(self, v): pass\nregister_converter(Q, 'q')\n"}, []),
    ({"a.py": "class Q:\n    def lost(self, v): pass\nprint(isinstance(1, Q))\n"}, ["lost"]),
    # Looked up in the module's own namespace, by a name built at run time.
    ({"a.py": "def _old(): pass\\ndef __getattr__(n):\\n    return globals()[f'_{n}']\\n"}, []),
    # The notebook display protocol.
    ({"a.py": "class Q:\n    def _repr_html_(self): pass\n"}, []),
])
def test_functions_a_framework_calls_are_alive(sources, dead):
    assert _dead_in(sources) == dead


def test_a_compatibility_import_is_not_unused():
    unused = DeadCodeDetector().analyze(SHIM, file_path="compat.py")["unused_imports"]
    assert [str(u).split(".")[-1] for u in unused] == ["json"]

