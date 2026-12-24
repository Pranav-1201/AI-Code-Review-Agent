"""The real API and a stand-in for GitHub, for frontend/e2e-accounts.

    python backend/tests/accounts_app.py <port> <address of the site>

Everything is stored in a new temporary directory. A scan is a stored report,
because these tests are about whose it is and not about what it finds.
"""

import json
import os
import sys
import tempfile
import threading
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

os.environ["DATA_DIR"] = tempfile.mkdtemp(prefix="repograde-e2e-")
for name in ("SCAN_DB_PATH", "API_KEY", "CELERY_BROKER_URL", "REDIS_URL"):
    os.environ.pop(name, None)

import uvicorn

import main
from backend.app.services import scan_manager
from backend.tests import fake_github

if __name__ == "__main__":
    port, os.environ["PUBLIC_ORIGIN"] = int(sys.argv[1]), sys.argv[2]
    github = fake_github.make_server()
    threading.Thread(target=github.serve_forever, daemon=True).start()
    os.environ.update({
        "GITHUB_CLIENT_ID": fake_github.CLIENT_ID,
        "GITHUB_CLIENT_SECRET": fake_github.CLIENT_SECRET,
        "GITHUB_WEB_URL": f"http://127.0.0.1:{github.server_port}",
        "GITHUB_API_URL": f"http://127.0.0.1:{github.server_port}",
    })
    report = json.loads(
        (ROOT / "frontend/public/examples/click.json").read_text(encoding="utf-8"))["result"]
    main.run_scan_pipeline = lambda scan_id, *_: scan_manager.complete_scan(scan_id, report)
    uvicorn.run(main.app, host="127.0.0.1", port=port, log_level="warning")
