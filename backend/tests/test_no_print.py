"""
The service logs. It never prints.
"""

import ast
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def test_nothing_prints():
    """A print has no level, no time and no scan id, and in main.py it went
    into the JSON of `python main.py <path>`."""
    printing = []
    for path in [ROOT / "main.py", *(ROOT / "backend" / "app").rglob("*.py")]:
        tree = ast.parse(path.read_text(encoding="utf-8"))
        printing += [
            f"{path.name}:{node.lineno}" for node in ast.walk(tree)
            if isinstance(node, ast.Call) and getattr(node.func, "id", "") == "print"
            and "json.dumps(report" not in ast.unparse(node)
        ]
    assert printing == []


def test_the_command_line_prints_json_only(tmp_path):
    (tmp_path / "a.py").write_text("x = 1\n", encoding="utf-8")
    done = subprocess.run([sys.executable, "main.py", str(tmp_path)], cwd=ROOT,
                          capture_output=True, text=True, encoding="utf-8", timeout=120)
    assert done.returncode == 0, done.stderr
    assert json.loads(done.stdout)["repository_summary"]["files_analyzed"] == 1
