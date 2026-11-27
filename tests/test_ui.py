"""Browser end-to-end checks of the web app (headless Chromium through Playwright for Node)."""
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent


def _playwright_available() -> bool:
    if not shutil.which("node"):
        return False
    probe = subprocess.run(["node", "-e", "require('playwright')"], capture_output=True)
    return probe.returncode == 0


@pytest.mark.skipif(not _playwright_available(), reason="Node with Playwright is not installed")
def test_web_app_end_to_end():
    result = subprocess.run(["node", str(ROOT / "tests" / "ui" / "ui_check.js")], capture_output=True, text=True, timeout=300)
    assert result.returncode == 0, result.stdout + result.stderr
