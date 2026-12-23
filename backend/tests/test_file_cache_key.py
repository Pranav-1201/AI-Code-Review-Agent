"""
A cached file review must belong to the file it is returned for.

The key covered the content, the imports, the role and the dead-code verdict.
The result also holds the file's path, and depends on the explanation depth,
so a file with the same content elsewhere, even in another repository, was
reported under the first one's path.
"""

from backend.app.analysis.heuristic_refactor_engine import HeuristicRefactorEngine
from backend.app.services import cache_manager
from backend.app.services import repository_review_engine as engine

CODE = "def run(q):\n    return eval(q)\n"


def _review(path, **kwargs):
    return engine.analyze_single_file(
        {"content": CODE, "file_name": path.split("/")[-1], "file_path": path},
        HeuristicRefactorEngine(), **kwargs)


def test_two_files_with_the_same_content_keep_their_own_paths(monkeypatch, tmp_path):
    monkeypatch.setattr(cache_manager, "CACHE_DIR", str(tmp_path))
    first, second = _review("one/util.py"), _review("two/util.py")
    assert first["file_path"] == "one/util.py"
    assert second["file_path"] == "two/util.py"
    assert {i["file"] for i in second["issues"]} == {"two/util.py"}


def test_the_same_file_is_still_served_from_the_cache(monkeypatch, tmp_path):
    monkeypatch.setattr(cache_manager, "CACHE_DIR", str(tmp_path))
    first = _review("one/util.py")
    monkeypatch.setattr(engine, "analyze_code", None)   # would raise if called
    assert _review("one/util.py") == first


def test_each_explanation_depth_has_its_own_entry(monkeypatch, tmp_path):
    monkeypatch.setattr(cache_manager, "CACHE_DIR", str(tmp_path))
    asked = []
    real = engine.analyze_code
    monkeypatch.setattr(engine, "analyze_code",
                        lambda *a, **k: asked.append(k["explanation_depth"]) or real(*a, **k))
    _review("one/util.py", explanation_depth="senior")
    _review("one/util.py", explanation_depth="junior")
    assert asked == ["senior", "junior"]
