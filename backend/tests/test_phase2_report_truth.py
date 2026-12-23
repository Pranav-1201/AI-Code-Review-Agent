"""Phase 2 / C4 to C6 and C8: what the report says about dependencies,
complexity, subprocess calls and files with nothing wrong.

Each case here is something a scan of pallets/click got wrong.
"""

import pytest

from backend.app.analysis import dependency_analyzer as da
from backend.app.services.llm_service import _generate_suggestions, analyze_code
from backend.app.services.repository_review_engine import _build_insights
from backend.app.services.security_analyzer import detect_security_issues


@pytest.fixture
def analyze(tmp_path, monkeypatch):
    monkeypatch.setattr(da, "_fetch_latest_pypi_version", lambda name: None)
    monkeypatch.setattr(da, "_query_osv", lambda *a, **k: ([], "checked"))

    def run(**files):
        for name, text in files.items():
            (tmp_path / name.replace("__", ".")).write_text(text, encoding="utf-8")
        return {d["name"]: d for d in da.analyze_dependencies(str(tmp_path))}

    return run


# ---------------------------------------------------------- C4

def test_pyproject_reads_declared_dependencies_and_nothing_else(analyze):
    deps = analyze(pyproject__toml="""
[project]
name = "x"
dependencies = ["rich==13.7.0", "typing-extensions>=4; python_version < '3.12'"]
classifiers = ["Typing :: Typed"]

[project.optional-dependencies]
color = ["colorama[win]>=0.4"]

[build-system]
requires = ["flit_core>=3.11,<4"]

[tool.pytest.ini_options]
addopts = ["--tb=short", "--basetemp={env_tmp_dir}"]
""")
    assert {n: d["scope"] for n, d in deps.items()} == {
        "rich": "runtime", "typing-extensions": "runtime",
        "colorama": "optional", "flit_core": "build",
    }
    assert deps["rich"]["version"] == "13.7.0"
    assert deps["typing-extensions"]["constraint"] == ">=4"


def test_poetry_dependencies_are_read(analyze):
    deps = analyze(pyproject__toml="""
[tool.poetry.dependencies]
python = "^3.11"
httpx = "^0.27"
celery = {version = "==5.3.6", extras = ["redis"]}
""")
    assert set(deps) == {"httpx", "celery"}
    assert deps["httpx"]["version"] == "unknown"
    assert deps["celery"]["version"] == "5.3.6"


def test_malformed_pyproject_costs_only_that_manifest(analyze):
    deps = analyze(pyproject__toml='[project\n"--tb=short"', requirements__txt="flask\n")
    assert set(deps) == {"flask"}


def test_setup_py_reads_requirement_lists_not_every_string(analyze):
    deps = analyze(setup__py='''
from setuptools import setup
REQUIRES = ["urllib3>=2", "certifi"]
setup(
    name="demo", version="1.0", author="Someone", license="MIT",
    packages=["demo"], keywords=["http"],
    install_requires=REQUIRES,
    extras_require={"socks": ["PySocks==1.7.1"]},
)
''')
    assert {n: d["scope"] for n, d in deps.items()} == {
        "urllib3": "runtime", "certifi": "runtime", "PySocks": "optional"}


def test_setup_py_reads_only_the_setup_call(analyze):
    deps = analyze(setup__py='''
import setuptools
other(install_requires=["decoy"])
setuptools.setup(install_requires=["real"])
setuptools.setup(install_requires=["second"])
''')
    assert set(deps) == {"real"}


@pytest.mark.parametrize("lockfile, reader", [
    ("requirements.lock", da._python_locked_versions),
    ("package-lock.json", da._npm_locked_versions),
])
def test_oversized_lockfile_is_ignored(tmp_path, monkeypatch, lockfile, reader):
    text = ("flask==3.0.0\n" if lockfile.endswith(".lock") else
            '{"packages": {"node_modules/vite": {"version": "6.0.0"}}}')
    (tmp_path / lockfile).write_text(text, encoding="utf-8")
    assert reader(str(tmp_path))
    monkeypatch.setattr(da, "MAX_LOCKFILE_BYTES", 5)
    assert reader(str(tmp_path)) == {}


# ---------------------------------------------------------- C5

def test_most_complex_files_ranks_by_the_worst_function():
    rows = [
        {"file_path": "many_small.py", "cyclomatic_complexity": 6.0,
         "max_cyclomatic_complexity": 7, "score": 90},
        {"file_path": "one_monster.py", "cyclomatic_complexity": 2.5,
         "max_cyclomatic_complexity": 35, "score": 60},
    ]
    top = _build_insights([], rows, "None", "None")["most_complex_files"]
    assert [f["file_path"] for f in top] == ["one_monster.py", "many_small.py"]
    assert top[0]["max_cyclomatic_complexity"] == 35


# ---------------------------------------------------------- C6

def _severity(call, prelude=""):
    code = f"import subprocess\n{prelude}\ndef f(cmd, args):\n    {call}\n"
    found = detect_security_issues(code, file_path="app.py")
    return [i["severity"] for i in found if i["type"] == "Command Injection"]


@pytest.mark.parametrize("call, severity", [
    # No shell: bandit B603 rates all of these Low.
    ("subprocess.run(cmd)", "Low"),
    ("subprocess.run([cmd, *args])", "Low"),
    ("subprocess.run('git status')", "Low"),
    # A shell, asked for one way or the other.
    ("subprocess.run(['sh', '-c', cmd])", "Medium"),
    ("subprocess.run(cmd, shell=True)", "High"),
    ("subprocess.run(cmd, shell=1)", "High"),
    ("subprocess.run(args=cmd, shell=True)", "High"),
    ("subprocess.run(shell=True, **args)", "High"),
    ("subprocess.run(cmd, shell=False)", "Low"),
    # Not decidable from here, so not cleared either.
    ("subprocess.run(cmd, shell=args)", "Medium"),
    ("subprocess.run(cmd, **args)", "Medium"),
    ("subprocess.run([cmd, '-c', args])", "Medium"),
])
def test_subprocess_severity_follows_whether_a_shell_is_involved(call, severity):
    assert _severity(call) == [severity]


def test_a_shell_decided_by_a_variable_is_reported_for_a_fixed_program():
    assert _severity("subprocess.run(['git', cmd], shell=args)") == ["Low"]
    assert _severity("subprocess.run(['git', cmd])") == []


@pytest.mark.parametrize("code", [
    "from hashlib import md5\ndef f(x):\n    return md5(x)\n",
    "from hashlib import sha1 as h\ndef f(x):\n    return h(x)\n",
    "import hashlib\ndef f(x):\n    return hashlib.md5(x)\n",
])
def test_weak_hash_is_found_however_it_is_imported(code):
    found = detect_security_issues(code, file_path="app.py")
    assert [i["type"] for i in found] == ["Weak Cryptography"]


def _types(code):
    return [i["type"] for i in detect_security_issues(code, file_path="app.py")]


def test_a_hash_declared_not_for_security_is_not_reported():
    code = "import hashlib\ndef f(x):\n    return hashlib.md5(x, usedforsecurity=%s)\n"
    assert _types(code % "False") == []
    assert _types(code % "True") == ["Weak Cryptography"]


@pytest.mark.parametrize("name, reported", [
    ("sign_request", False), ("hmac_of", False),
    # "sign" inside "signal", "mac" inside "machine".
    ("authorize_signal", True), ("machine_id", True),
])
def test_signing_is_recognised_by_word_not_by_substring(name, reported):
    code = f"import hashlib\ndef {name}(x):\n    return hashlib.sha1(x)\n"
    assert _types(code) == (["Weak Cryptography"] if reported else [])


@pytest.mark.parametrize("code", [
    "import pickle\npickle.loads(b)\n",
    "from pickle import loads\nloads(b)\n",
    "from pickle import load as read\nread(b)\n",
])
def test_unpickling_is_found_however_it_is_imported(code):
    assert _types(code) == ["Unsafe Deserialization"]
    assert _types("from json import loads\nloads(b)\n") == []


def test_a_local_function_named_run_is_not_a_subprocess_call():
    code = ("from flask import request\ndef run(x): pass\n"
            "def view():\n    run(request.args['c'])\n")
    assert _types(code) == []


def test_yaml_load_means_pyyaml():
    assert _types("from ruamel.yaml import YAML\nyaml = YAML()\nyaml.load(open('f'))\n") == []
    for code in ("import yaml\nyaml.load(open('f'))\n",
                 "from ruamel import yaml\nyaml.load(open('f'))\n",
                 "from ruamel.yaml import YAML\nyaml = YAML(typ='unsafe')\nyaml.load(open('f'))\n",
                 # One function's safe object says nothing about another's module.
                 "import yaml\ndef a():\n    yaml = YAML()\ndef b():\n    yaml.load(open('f'))\n",
                 "yaml = make()\nyaml = YAML()\nyaml.load(open('f'))\n"):
        assert _types(code) == ["Unsafe Deserialization"], code


@pytest.mark.parametrize("call", [
    "subprocess.run(request.args['c'])",
    "subprocess.run(args=request.args['c'])",
    "subprocess.check_output(request.args['c'])",
    "run(request.args['c'])",
    "shell_out(request.args['c'])",
])
def test_untrusted_input_without_a_shell_is_still_critical(call):
    code = ("import subprocess\nfrom subprocess import run, check_output as shell_out\n"
            "from flask import request\n"
            f"def view():\n    {call}\n")
    found = detect_security_issues(code, file_path="app.py")
    assert [i["severity"] for i in found if i["type"] == "Command Injection"] == ["Critical"]


def test_list_arguments_are_not_advised_where_they_are_already_used():
    issue = {"type": "Command Injection"}
    quiet = {**issue, "description": "dynamic argument to subprocess, no shell involved"}
    loud = {**issue, "description": "dynamic argument with shell=True"}
    args = dict(code="", functions=[], imports=[], complexity={})
    assert not any("list arguments" in s for s in _generate_suggestions(
        security_issues=[quiet], **args))
    assert any("list arguments" in s for s in _generate_suggestions(
        security_issues=[loud], **args))


# ---------------------------------------------------------- C8

def test_a_clean_file_gets_no_advice_and_no_summary():
    code = '"""Helpers."""\n\n\ndef add(a, b):\n    """Add."""\n    return a + b\n'
    out = analyze_code(code, functions=["add"], imports=[], language="python",
                       security_issues=[], complexity_metrics=[
                           {"_filename": "add.py", "_doc_coverage": 100.0,
                            "_undocumented_count": 0}])
    assert out["analysis"]["suggestions"] == []
    assert out["analysis"]["explanation"] == ""


def test_a_file_with_something_to_say_still_says_it():
    code = "def f():\n    return 1\n"
    out = analyze_code(code, functions=["f"], imports=[], language="python",
                       security_issues=[{"type": "X", "severity": "High", "description": "d"}],
                       complexity_metrics=[{"_filename": "f.py", "_doc_coverage": 0.0,
                                            "_undocumented_count": 1}])
    text = out["analysis"]["explanation"]
    assert "0.0%" in text and "1 High" in text
    # A guess from the line count, presented as knowledge of the file.
    assert "core module" not in text and "utility or component" not in text
