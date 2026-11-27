"""The browser engine (docs/engine.js) must reach the same conclusions as the Python engine, word for word."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

from close_copilot.data_gen import build_dataset
from close_copilot.engine import CloseEngine
from close_copilot.pipeline import records
from close_copilot.agent import OfflineAgent
from close_copilot.tools import CloseTools

ROOT = Path(__file__).resolve().parents[1]
FIELDS = ["summary", "root_cause", "recommendation", "route_to", "recommended_action", "confidence", "draft",
          "proposed_journal", "approvals_required", "low_confidence", "related"]

NODE = """
const E = require(process.argv[1]);
const data = JSON.parse(require('fs').readFileSync(0, 'utf8'));
process.stdout.write(JSON.stringify(E.runAll(data).map(r => ({item_id: r.item_id, status: r.status, severity: r.severity,
  impact: r.impact, checks: r.checks, findings: r.findings.map(f => ({code: f.code, severity: f.severity, message: f.message, value: f.value})),
  agent: r.agent}))));
"""


@pytest.mark.skipif(shutil.which("node") is None, reason="Node.js not installed")
def test_browser_engine_matches_python():
    data = build_dataset()
    out = subprocess.run(["node", "-e", NODE, str(ROOT / "docs" / "engine.js")], input=json.dumps(data),
                         capture_output=True, text=True, check=True)
    js = {r["item_id"]: r for r in json.loads(out.stdout)}
    engine = CloseEngine(data)
    agent = OfflineAgent(CloseTools(data, engine))
    recs = records(data)
    py = engine.run()
    assert len(js) == len(py)
    for r in py:
        j = js[r.item_id]
        d = r.to_dict()
        assert j["status"] == d["status"] and j["severity"] == d["severity"], r.item_id
        assert j["checks"] == d["checks"], r.item_id
        assert abs(j["impact"] - d["impact"]) < 0.01, r.item_id
        assert [(f["code"], f["severity"], f["message"]) for f in j["findings"]] == \
               [(f["code"], f["severity"], f["message"]) for f in d["findings"]], r.item_id
        if r.findings:
            a = agent.review(recs[r.item_id], r)
            for k in FIELDS:
                assert json.loads(json.dumps(a.get(k))) == j["agent"].get(k), (r.item_id, k)
