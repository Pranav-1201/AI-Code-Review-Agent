"""
What a scan is allowed to load.

A scan used to import PyTorch and download an embedding model from
huggingface.co, then throw the result away. It cost about 500 MB of resident
memory and half a minute, and it stayed hidden because a warm per-file cache
skips the code that did it. These tests look at the imports instead.
"""

import ast
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

# Distribution names that differ from the module they install.
MODULE_NAMES = {"gitpython": "git", "sentry-sdk": "sentry_sdk"}

# Declared for a reason other than an import in shipped code.
NOT_IMPORTED = {
    "uvicorn",   # the server command in the Dockerfile
    "pytest",    # the suite
    "httpx",     # starlette's TestClient transport
}


def _shipped_files():
    yield ROOT / "main.py"
    for folder in ("backend/app", "backend/database"):
        yield from (ROOT / folder).rglob("*.py")


def _third_party_imports():
    found = {}
    for path in _shipped_files():
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Import):
                names = [alias.name for alias in node.names]
            elif isinstance(node, ast.ImportFrom) and not node.level:
                names = [node.module]
            else:
                continue
            for name in names:
                top = name.split(".")[0]
                if top not in sys.stdlib_module_names and top != "backend":
                    found.setdefault(top, set()).add(path.name)
    return found


def _declared():
    declared = set()
    for line in (ROOT / "requirements.txt").read_text(encoding="utf-8").splitlines():
        match = re.match(r"[A-Za-z0-9._-]+", line.split("#")[0].strip())
        if match:
            declared.add(match.group(0).lower())
    return declared


def _module(distribution):
    return MODULE_NAMES.get(distribution, distribution.replace("-", "_"))


# billiard is declared by celery and is the pool celery workers require.
# starlette is FastAPI's own base and main.py is the entry point.
TRANSITIVE = {"billiard", "starlette", "main"}


def test_every_shipped_import_is_a_declared_dependency():
    allowed = {_module(d) for d in _declared()} | TRANSITIVE
    undeclared = {name: files for name, files in _third_party_imports().items()
                  if name not in allowed}
    assert undeclared == {}


def test_every_declared_dependency_is_imported():
    imported = set(_third_party_imports())
    unused = {d for d in _declared() - NOT_IMPORTED if _module(d) not in imported}
    assert unused == set()


def test_reviewing_a_file_loads_no_machine_learning_library(tmp_path):
    """In a fresh process, because another test may have imported one already."""
    script = (
        "import sys\n"
        "from backend.app.services.llm_service import analyze_code\n"
        "analyze_code('def f(a):\\n    return a\\n')\n"
        "print(sorted({m.split('.')[0] for m in sys.modules}"
        " & {'torch', 'transformers', 'sentence_transformers', 'faiss'}))\n"
    )
    done = subprocess.run([sys.executable, "-c", script], cwd=ROOT, text=True,
                          capture_output=True, timeout=120)
    assert done.returncode == 0, done.stderr
    assert done.stdout.strip().splitlines()[-1] == "[]"
