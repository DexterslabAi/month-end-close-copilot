"""End-to-end run: build data, run the controls, review every flagged item, write results for the UI.

    python -m close_copilot.pipeline                   # offline agent, no API key needed
    python -m close_copilot.pipeline --live            # Claude agent (needs ANTHROPIC_API_KEY)
    python -m close_copilot.pipeline --input my.xlsx   # run on a filled Excel template
"""
from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

from .agent import close_briefing, make_agent
from .data_gen import write_dataset
from .engine import CHECK_LABELS, FINDING_LABELS, CloseEngine
from .excel_io import export_template, read_workbook
from .tools import CloseTools

ROOT = Path(__file__).resolve().parents[2]


def records(data: dict) -> dict:
    return {**{t["task_id"]: t for t in data["tasks"]}, **{r["rec_id"]: r for r in data["reconciliations"]},
            **{j["je_id"]: j for j in data["journals"]}, **{f"FLX-{f['account']}": f for f in data["flux"]},
            **{a["accrual_id"]: a for a in data["accruals"]}}


def compute_kpis(data: dict, results: list, reviews: dict) -> dict:
    by_kind = lambda k: [r for r in results if r.kind == k]
    tasks, recs, jes, flux = by_kind("task"), by_kind("reconciliation"), by_kind("journal"), by_kind("flux")
    tdata = {t["task_id"]: t for t in data["tasks"]}
    done = sum(1 for t in data["tasks"] if t["status"] == "Complete")
    recs_clean = sum(1 for r in recs if not r.findings)
    jes_clean = sum(1 for r in jes if not r.findings)
    flux_ok = sum(1 for r in flux if not r.findings or reviews[r.item_id]["recommendation"] == "Accept commentary")
    readiness = round(100 * (0.4 * done / len(tasks) + 0.3 * recs_clean / len(recs) + 0.2 * jes_clean / len(jes)
                             + 0.1 * flux_ok / len(flux)))
    proposals = [v["proposed_journal"] for v in reviews.values() if v.get("proposed_journal")]
    accounts = {a["account"]: a for a in data["accounts"]}
    pnl = -sum(l["debit"] - l["credit"] for p in proposals for l in p["lines"] if accounts[l["account"]]["statement"] == "PL")
    return {
        "readiness": readiness,
        "tasks": len(tasks), "tasks_done": done,
        "tasks_overdue": sum(1 for r in tasks if any(f.code == "OVERDUE" for f in r.findings)),
        "tasks_blocked": sum(1 for r in tasks if any(f.code == "BLOCKED" for f in r.findings)),
        "critical_open": sum(1 for t in tdata.values() if t["critical_path"] and t["status"] != "Complete"),
        "recs": len(recs), "recs_clean": recs_clean, "recs_flagged": len(recs) - recs_clean,
        "unexplained": round(sum(f.value for r in recs for f in r.findings if f.code in ("UNEXPLAINED_DIFF", "IC_MISMATCH")), 2),
        "journals": len(jes), "journals_flagged": len(jes) - jes_clean,
        "sod_breaches": sum(1 for r in results for f in r.findings if f.code in ("SELF_APPROVED", "TASK_SOD", "REVIEWER_SOD")),
        "flux_flagged": sum(1 for r in flux if r.findings),
        "proposals": len(proposals), "proposal_value": round(sum(p["total"] for p in proposals), 2), "pnl_effect": round(pnl, 2),
        "queue": sum(1 for r in results if r.findings),
    }


def run(live: bool = False, input_path: Path | None = None) -> dict:
    data = read_workbook(input_path) if input_path else write_dataset(ROOT / "data")
    engine = CloseEngine(data)
    tools = CloseTools(data, engine)
    agent = make_agent(tools, live)
    recs = records(data)
    results = engine.run()
    reviews = {r.item_id: agent.review(recs[r.item_id], r) for r in results if r.findings}
    kpis = compute_kpis(data, results, reviews)
    queue = [{**r.to_dict(), "headline": FINDING_LABELS[r.to_dict()["findings"][0]["code"]].lower(), "agent": reviews[r.item_id]}
             for r in results if r.findings]
    result = {
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
        "agent_mode": agent.mode, "company": data["company"], "check_labels": CHECK_LABELS, "finding_labels": FINDING_LABELS,
        "kpis": kpis, "briefing": close_briefing(kpis, queue), "queue": queue,
        "clear": [r.to_dict() for r in results if not r.findings],
    }
    if input_path:
        return result
    (ROOT / "data" / "results.json").write_text(json.dumps(result, indent=2))
    # The web app runs the same rules in the browser, so it ships the raw data set, not the results.
    (ROOT / "docs" / "sample-data.js").write_text("window.CLOSE_SAMPLE = " + json.dumps(data, separators=(",", ":")) + ";\n")
    export_template(data, ROOT / "docs" / "close-data-template.xlsx")
    return result


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--live", action="store_true", help="use Claude for the review (needs ANTHROPIC_API_KEY)")
    p.add_argument("--input", type=Path, help="run on a filled Excel template instead of the demo data")
    a = p.parse_args()
    r = run(live=a.live, input_path=a.input)
    k = r["kpis"]
    print(f"[{r['agent_mode']}] readiness {k['readiness']}% | {k['queue']} items need action | "
          f"{k['proposals']} draft journals (EUR {k['proposal_value']:,.2f}), none posted")
    for line in r["briefing"]:
        print(" -", line)
