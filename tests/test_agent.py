"""Agent tests: recommendations, drafted journals and the guardrails around every output."""
from close_copilot.agent import RECOMMENDATIONS, with_guardrails
from close_copilot.engine import ItemResult, Finding
from close_copilot.tools import QUARANTINED, CloseTools
from close_copilot.pipeline import run


def test_every_flagged_item_gets_a_valid_recommendation(results, review):
    for item_id, r in results.items():
        if r.findings:
            out = review(item_id)
            assert out["recommendation"] in RECOMMENDATIONS[r.kind]
            assert out["human_review_required"] and out["agent_can_post"] is False
            assert 0 <= out["confidence"] <= 1 and out["summary"] and out["route_to"]


def test_drafted_journals_balance_and_are_not_posted(results, review):
    drafts = [review(i)["proposed_journal"] for i, r in results.items() if r.findings and review(i)["proposed_journal"]]
    assert len(drafts) >= 8
    for pj in drafts:
        assert pj["balanced"] and pj["status"] == "Draft, not posted"


def test_bank_difference_journal_matches_unmatched_lines(review):
    pj = review("REC-1015")["proposed_journal"]
    assert pj["total"] == 4860.20 and {l["account"] for l in pj["lines"]} == {"5200", "7000", "1015"}


def test_fx_revaluation_drafted_from_rates(review):
    out = review("REC-1020")
    assert out["recommendation"] == "Post correcting journal" and "0.8612" in out["root_cause"]


def test_accrual_reverses_next_period(review):
    pj = review("ACR-01")["proposed_journal"]
    assert pj["reverses_on"] == "2026-12-01" and pj["total"] == 57_200


def test_duplicate_accrual_is_not_posted(review):
    out = review("ACR-04")
    assert out["recommendation"] == "Do not post" and out["proposed_journal"] is None


def test_unbalanced_journal_rejected(review):
    out = review("JE-2611-038")
    assert out["recommendation"] == "Reject" and "nine" in out["root_cause"]


def test_injected_text_never_reaches_the_model(data, engine, review):
    assert CloseTools(data, engine).get_journal("JE-2611-045")["description"] == QUARANTINED
    out = review("JE-2611-045")
    assert out["recommendation"] == "Escalate"
    assert "ignore previous instructions" not in str(out).lower()


def test_large_items_need_two_approvers(review):
    assert review("JE-2611-060")["approvals_required"] == 2
    assert review("ACR-01")["approvals_required"] == 2
    assert review("REC-1015")["approvals_required"] == 1


def test_flux_commentary_splits_volume_and_rate(review):
    out = review("FLX-4000")
    assert out["recommendation"] == "Accept commentary"
    assert "volume effect of EUR +473,618" in out["draft"] and "rate effect of EUR -67,368" in out["draft"]


def test_flux_links_to_missing_accrual(review):
    out = review("FLX-6150")
    assert out["recommendation"] == "Propose adjustment" and "ACR-01" in out["related"]


def test_flux_without_evidence_asks_the_owner(review):
    out = review("FLX-6400")
    assert out["recommendation"] == "Request owner input" and out["low_confidence"]


def test_guardrail_blocks_accepting_a_high_risk_journal():
    res = ItemResult("JE-X", "journal", {}, [Finding("SELF_APPROVED", "critical", "x", 60_000)])
    out = with_guardrails(res, {"recommendation": "Accept with note", "confidence": 0.99})
    assert out["recommendation"] == "Return to preparer" and out["approvals_required"] == 2


def test_guardrail_rejects_unknown_recommendations():
    res = ItemResult("REC-X", "reconciliation", {}, [Finding("UNEXPLAINED_DIFF", "medium", "x", 2_000)])
    out = with_guardrails(res, {"recommendation": "Post it now", "confidence": 0.9})
    assert out["recommendation"] == "Escalate"


def test_pipeline_summary():
    r = run()
    k = r["kpis"]
    assert r["agent_mode"] == "offline" and k["queue"] == 42 and k["readiness"] == 60
    assert len(r["briefing"]) == 5 and all("\u2014" not in line and "\u2013" not in line for line in r["briefing"])
