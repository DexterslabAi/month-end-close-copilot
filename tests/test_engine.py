"""Control tests: every planted scenario must be caught, and the clean population must pass."""
import copy
import json
import re

import pytest

from close_copilot.data_gen import build_dataset
from close_copilot.engine import CloseEngine


def codes(results, item_id):
    return {f.code for f in results[item_id].findings}


# ---------------------------------------------------------------- tasks
def test_overdue_critical_task_is_high_and_lists_downstream(results):
    r = results["T11"]
    assert codes(results, "T11") == {"OVERDUE"} and r.severity == "high"
    assert {"T19", "T23", "T24", "T30", "T36"} <= set(r.findings[0].detail["downstream"])


def test_overdue_non_critical_task_is_medium(results):
    assert codes(results, "T15") == {"OVERDUE"} and results["T15"].severity == "medium"


def test_tasks_blocked_only_by_late_predecessors(results):
    assert codes(results, "T19") == {"BLOCKED"} and codes(results, "T25") == {"BLOCKED"}
    assert results["T24"].status == "clear"      # waits on T19, which is due today, not late


def test_task_preparer_cannot_review_own_task(results):
    assert codes(results, "T14") == {"TASK_SOD"}


# ------------------------------------------------------ reconciliations
def test_unexplained_bank_difference(results, engine, data):
    rec = next(r for r in data["reconciliations"] if r["rec_id"] == "REC-1015")
    assert engine.rec_difference(rec) == 4860.20
    assert codes(results, "REC-1015") == {"UNEXPLAINED_DIFF"}


def test_reconciling_items_explain_difference(results):
    assert results["REC-1010"].status == "clear"


def test_intercompany_mismatch_uses_its_own_code(results):
    assert codes(results, "REC-1400") == {"IC_MISMATCH"} and results["REC-1400"].severity == "high"


def test_suspense_must_be_nil(results):
    assert codes(results, "REC-2900") == {"SUSPENSE_BALANCE"}


def test_stale_items_and_sod(results):
    assert codes(results, "REC-1300") == {"STALE_ITEMS"}
    assert codes(results, "REC-2950") == {"STALE_ITEMS"}
    assert codes(results, "REC-1510") == {"REVIEWER_SOD"}
    assert codes(results, "REC-1050") == {"NOT_PREPARED"}


def test_materiality_threshold_is_configurable(data):
    eng = CloseEngine(data, {"REC_MATERIALITY": 5_000})
    assert eng.evaluate_rec(next(r for r in data["reconciliations"] if r["rec_id"] == "REC-1015")).status == "clear"


# ------------------------------------------------------------- journals
def test_self_approval_is_critical(results):
    assert codes(results, "JE-2611-014") == {"SELF_APPROVED"} and results["JE-2611-014"].severity == "critical"
    assert codes(results, "JE-2611-060") == {"SELF_APPROVED", "DUAL_APPROVAL_MISSING", "ROUND_AMOUNT"}


def test_unbalanced_journal_flags_transposition(results):
    f = results["JE-2611-038"].findings[0]
    assert f.code == "UNBALANCED" and f.detail["difference"] == 720 and f.detail["transposition"]


def test_prompt_injection_out_of_hours_and_unauthorised(results):
    assert codes(results, "JE-2611-045") == {"PROMPT_INJECTION", "OUT_OF_HOURS", "SENSITIVE_ACCOUNT", "NO_SUPPORT"}


def test_revenue_posting_by_unauthorised_user(results):
    assert codes(results, "JE-2611-031") == {"SENSITIVE_ACCOUNT", "DUAL_APPROVAL_MISSING"}


def test_clean_population_passes(results, data):
    planted = {14, 22, 27, 31, 38, 45, 58, 60}
    for j in data["journals"]:
        if int(j["je_id"][-3:]) not in planted:
            assert results[j["je_id"]].status == "clear", j["je_id"]


# ----------------------------------------------------------------- flux
def test_flux_needs_both_thresholds(results):
    assert results["FLX-5010"].status == "clear"     # +10.0% but only EUR 21,500
    assert results["FLX-4010"].status == "clear"     # EUR 35,800 but only -4.3%
    assert codes(results, "FLX-6150") == {"FLUX_PRIOR", "FLUX_BUDGET"}


def test_flux_favourability_depends_on_account_type(engine, data):
    rev = engine.flux_figures(next(f for f in data["flux"] if f["account"] == "4000"))
    cost = engine.flux_figures(next(f for f in data["flux"] if f["account"] == "5000"))
    assert rev["favourable_prior"] and not cost["favourable_prior"]


# ------------------------------------------------------------- accruals
def test_missing_invoice_requires_accrual(results):
    assert codes(results, "ACR-01") == {"ACCRUAL_REQUIRED"} and results["ACR-01"].impact == 57_200
    assert results["ACR-02"].status == "clear"


def test_manual_accrual_prevents_duplicate(results):
    assert codes(results, "ACR-04") == {"DUPLICATE_ACCRUAL"}


def test_aged_goods_receipts(results):
    assert codes(results, "ACR-09") == {"STALE_GRNI"} and codes(results, "ACR-12") == {"STALE_GRNI"}
    assert results["ACR-10"].status == "clear"


# ----------------------------------------------------------- data rules
def test_no_date_falls_on_the_13th():
    assert not re.findall(r"\d{4}-\d{2}-13\b", json.dumps(build_dataset()))


def test_flux_categories_tie_to_totals(data):
    for f in data["flux"]:
        assert round(sum(c["current"] for c in f["categories"]), 2) == f["current"]


@pytest.mark.parametrize("hour,flag", [(6, True), (7, False), (19, False), (20, True)])
def test_business_hours_boundaries(data, hour, flag):
    j = copy.deepcopy(next(x for x in data["journals"] if x["je_id"] == "JE-2611-001"))
    j["entered_at"] = f"2026-12-01 {hour:02d}:30"
    r = CloseEngine(data).evaluate_journal(j)
    assert ("OUT_OF_HOURS" in {f.code for f in r.findings}) is flag
