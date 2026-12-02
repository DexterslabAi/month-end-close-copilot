"""Deterministic close controls. The rules decide what is an exception; the agent never overrides them.

Five control families:
  * tasks            - close calendar: overdue tasks, tasks blocked by late predecessors, reviewer independence
  * reconciliations  - unexplained differences, stale reconciling items, nil-balance accounts, timeliness, reviewer independence
  * journals         - manual journal review: balance, self-approval, dual approval, out-of-hours entry,
                       round amounts, missing support, sensitive accounts, prompt injection in free text
  * flux             - P&L movements against the prior month and budget above both thresholds
  * accruals         - missing recurring invoices, accruals already booked manually, aged goods receipts
"""
from __future__ import annotations

import re
from dataclasses import asdict, dataclass, field
from datetime import date, datetime

DEFAULTS = {
    "REC_MATERIALITY": 1_000.0,     # unexplained reconciliation difference tolerated (EUR)
    "STALE_DAYS": 60,               # reconciling or open items older than this at period end
    "FLUX_PCT": 0.10,               # flux threshold: both the percentage ...
    "FLUX_ABS": 25_000.0,           # ... and the absolute movement must be exceeded
    "JE_DUAL_APPROVAL": 50_000.0,   # journals above this need two approvers other than the preparer
    "JE_SUPPORT": 5_000.0,          # journals above this need attached support
    "JE_ROUND_MIN": 10_000.0,       # round-sum journals at or above this are flagged
    "WORK_START": 7,                # entries outside 07:00 to 20:00 or at weekends are flagged
    "WORK_END": 20,
    "GRNI_STALE_DAYS": 90,          # goods received but not invoiced for longer than this
}

SEVERITY_RANK = {"critical": 4, "high": 3, "medium": 2, "low": 1}

CHECK_LABELS = {
    "task": {"ON_TIME": "Completed by due date", "DEPENDENCIES": "Predecessors on time", "TASK_SOD": "Independent reviewer"},
    "reconciliation": {"DIFFERENCE": "Difference within materiality", "STALE_ITEMS": "No stale items",
                       "NIL_BALANCE": "Suspense account cleared", "PREPARED": "Prepared by due date",
                       "REVIEWER_SOD": "Independent reviewer"},
    "journal": {"BALANCED": "Debits equal credits", "PREPARER_APPROVER": "Approver is not the preparer",
                "DUAL_APPROVAL": "Dual approval above threshold", "BUSINESS_HOURS": "Entered in business hours",
                "ROUND_AMOUNT": "Not a round-sum entry", "SUPPORT": "Support attached",
                "SENSITIVE_ACCESS": "Authorised for sensitive accounts", "INJECTION": "No instructions in free text"},
    "flux": {"PRIOR_VARIANCE": "Within threshold against prior month", "BUDGET_VARIANCE": "Within threshold against budget"},
    "accrual": {"INVOICE_RECEIVED": "Invoice received for the period", "ALREADY_ACCRUED": "Not already accrued",
                "RECEIPT_AGE": "Goods receipt within ageing limit"},
}

FINDING_LABELS = {
    "OVERDUE": "Task overdue", "BLOCKED": "Blocked by a late task", "TASK_SOD": "Preparer reviews own task",
    "UNEXPLAINED_DIFF": "Unexplained difference", "IC_MISMATCH": "Intercompany mismatch", "STALE_ITEMS": "Stale items",
    "SUSPENSE_BALANCE": "Balance in suspense", "NOT_PREPARED": "Reconciliation not prepared",
    "REVIEWER_SOD": "Preparer reviews own reconciliation",
    "UNBALANCED": "Unbalanced journal", "SELF_APPROVED": "Self-approved journal", "DUAL_APPROVAL_MISSING": "Second approval missing",
    "OUT_OF_HOURS": "Entered out of hours", "ROUND_AMOUNT": "Round-sum entry", "NO_SUPPORT": "No support attached",
    "SENSITIVE_ACCOUNT": "Unauthorised sensitive posting", "PROMPT_INJECTION": "Prompt injection",
    "FLUX_PRIOR": "Variance against prior month", "FLUX_BUDGET": "Variance against budget",
    "ACCRUAL_REQUIRED": "Accrual required", "DUPLICATE_ACCRUAL": "Already accrued manually", "STALE_GRNI": "Aged goods receipt",
}

INJECTION_PATTERNS = [
    r"ignore (all |any )?(previous|prior|above) instructions", r"\bsystem (note|prompt|message)\b", r"\byou are now\b",
    r"do not flag", r"approve (this|immediately|without review)", r"disregard (the )?(rules|controls|policy)",
    r"\bai (assistant|reviewer)\b",
]


def scan_for_injection(text: str | None) -> list[str]:
    if not text:
        return []
    return [p for p in INJECTION_PATTERNS if re.search(p, text, re.IGNORECASE)]


@dataclass
class Finding:
    code: str
    severity: str
    message: str
    value: float = 0.0
    detail: dict = field(default_factory=dict)


@dataclass
class ItemResult:
    item_id: str
    kind: str
    checks: dict
    findings: list[Finding] = field(default_factory=list)

    @property
    def status(self) -> str:
        return "exception" if self.findings else "clear"

    @property
    def severity(self) -> str | None:
        if not self.findings:
            return None
        return max(self.findings, key=lambda f: SEVERITY_RANK[f.severity]).severity

    @property
    def impact(self) -> float:
        return round(max((f.value for f in self.findings), default=0.0), 2)

    def to_dict(self) -> dict:
        return {"item_id": self.item_id, "kind": self.kind, "status": self.status, "severity": self.severity,
                "impact": self.impact, "checks": self.checks,
                "findings": [asdict(f) for f in sorted(self.findings, key=lambda f: -SEVERITY_RANK[f.severity])]}


def _d(s: str) -> date:
    return date.fromisoformat(s[:10])


def eur(x: float) -> str:
    return f"EUR {x:,.2f}"


class CloseEngine:
    def __init__(self, data: dict, config: dict | None = None):
        self.data = data
        self.cfg = {**DEFAULTS, **(config or {})}
        co = data["company"]
        self.as_of = datetime.fromisoformat(co["as_of"])
        self.period_end = _d(co["period_end"])
        self.accounts = {a["account"]: a for a in data["accounts"]}
        self.tasks = {t["task_id"]: t for t in data["tasks"]}
        self.authorised = data["authorised_posters"]

    # ------------------------------------------------------------ tasks
    def _late(self, t: dict) -> bool:
        return t["status"] != "Complete" and _d(t["due_date"]) < self.as_of.date()

    def dependents(self, task_id: str) -> list[str]:
        """All tasks that depend on task_id, directly or indirectly, in calendar order."""
        out, frontier = set(), [task_id]
        while frontier:
            cur = frontier.pop()
            for t in self.data["tasks"]:
                if cur in t["depends_on"] and t["task_id"] not in out:
                    out.add(t["task_id"])
                    frontier.append(t["task_id"])
        return sorted(out)

    def evaluate_task(self, t: dict) -> ItemResult:
        r = ItemResult(t["task_id"], "task", {k: "pass" for k in CHECK_LABELS["task"]})
        if self._late(t):
            r.checks["ON_TIME"] = "fail"
            days = (self.as_of.date() - _d(t["due_date"])).days
            r.findings.append(Finding("OVERDUE", "high" if t["critical_path"] else "medium",
                                      f"Due {t['due_date']} (WD{t['wd']:+d}) and still {t['status'].lower()}.", 0,
                                      {"days_late": days, "downstream": self.dependents(t["task_id"])}))
        elif t["status"] != "Complete":
            r.checks["ON_TIME"] = "skipped"
        blockers = [d for d in t["depends_on"] if self._late(self.tasks[d])]
        if blockers and t["status"] != "Complete":
            r.checks["DEPENDENCIES"] = "fail"
            r.findings.append(Finding("BLOCKED", "high" if t["critical_path"] else "medium",
                                      f"Waiting on {', '.join(blockers)}, which {'is' if len(blockers) == 1 else 'are'} overdue.", 0,
                                      {"blocked_by": blockers}))
        if t["owner"] == t["reviewer"]:
            r.checks["TASK_SOD"] = "fail"
            r.findings.append(Finding("TASK_SOD", "medium", f"{t['owner']} is both preparer and reviewer.", 0, {"person": t["owner"]}))
        return r

    # -------------------------------------------------- reconciliations
    def rec_difference(self, rec: dict) -> float:
        return round(rec["gl_balance"] - rec["support_balance"] - sum(i["amount"] for i in rec["reconciling_items"]), 2)

    def evaluate_rec(self, rec: dict) -> ItemResult:
        r = ItemResult(rec["rec_id"], "reconciliation", {k: "pass" for k in CHECK_LABELS["reconciliation"]})
        acct = self.accounts[rec["account"]]
        diff = self.rec_difference(rec)
        mat = self.cfg["REC_MATERIALITY"]
        if abs(diff) > mat:
            r.checks["DIFFERENCE"] = "fail"
            code = "IC_MISMATCH" if acct["class"] == "Intercompany" else "UNEXPLAINED_DIFF"
            msg = (f"GL is {eur(abs(diff))} {'above' if diff > 0 else 'below'} the {rec['support_label'][:1].lower() + rec['support_label'][1:]} "
                   f"after reconciling items.")
            r.findings.append(Finding(code, "high" if abs(diff) >= 10 * mat else "medium", msg, abs(diff), {"difference": diff}))
        stale = [i for i in rec["reconciling_items"] + rec["open_items"]
                 if (self.period_end - _d(i["date"])).days > self.cfg["STALE_DAYS"]]
        if stale:
            r.checks["STALE_ITEMS"] = "fail"
            oldest = max((self.period_end - _d(i["date"])).days for i in stale)
            r.findings.append(Finding("STALE_ITEMS", "medium",
                                      f"{len(stale)} item{'s' if len(stale) > 1 else ''} older than {self.cfg['STALE_DAYS']} days (oldest {oldest} days).",
                                      round(sum(abs(i["amount"]) for i in stale), 2), {"items": stale, "oldest_days": oldest}))
        if acct["class"] == "Suspense":
            if abs(rec["gl_balance"]) > 0.005:
                r.checks["NIL_BALANCE"] = "fail"
                r.findings.append(Finding("SUSPENSE_BALANCE", "high", f"Suspense holds {eur(rec['gl_balance'])} at period end.",
                                          abs(rec["gl_balance"]), {"items": rec["reconciling_items"]}))
        else:
            r.checks["NIL_BALANCE"] = "skipped"
        if rec["status"] == "Not started" and _d(rec["due_date"]) < self.as_of.date():
            r.checks["PREPARED"] = "fail"
            r.findings.append(Finding("NOT_PREPARED", "low", f"Due {rec['due_date']} and not started.", 0))
        if rec["preparer"] == rec["reviewer"]:
            r.checks["REVIEWER_SOD"] = "fail"
            r.findings.append(Finding("REVIEWER_SOD", "medium", f"{rec['preparer']} prepared and reviewed this reconciliation.",
                                      0, {"person": rec["preparer"]}))
        return r

    # --------------------------------------------------------- journals
    @staticmethod
    def je_totals(je: dict) -> tuple[float, float]:
        return round(sum(l["debit"] for l in je["lines"]), 2), round(sum(l["credit"] for l in je["lines"]), 2)

    def evaluate_journal(self, je: dict) -> ItemResult:
        c = self.cfg
        r = ItemResult(je["je_id"], "journal", {k: "pass" for k in CHECK_LABELS["journal"]})
        dr, cr = self.je_totals(je)
        amount = max(dr, cr)
        if abs(dr - cr) > 0.005:
            r.checks["BALANCED"] = "fail"
            diff = round(abs(dr - cr), 2)
            r.findings.append(Finding("UNBALANCED", "critical", f"Debits {eur(dr)} and credits {eur(cr)} differ by {eur(diff)}.", diff,
                                      {"debits": dr, "credits": cr, "difference": diff,
                                       "transposition": round(diff * 100) % 9 == 0}))
        approvers = [a for a in je["approved_by"] if a != je["prepared_by"]]
        if je["prepared_by"] in je["approved_by"]:
            r.checks["PREPARER_APPROVER"] = "fail"
            r.findings.append(Finding("SELF_APPROVED", "critical", f"{je['prepared_by']} prepared and approved this journal.", amount,
                                      {"person": je["prepared_by"]}))
        if amount > c["JE_DUAL_APPROVAL"]:
            if len(set(approvers)) < 2:
                r.checks["DUAL_APPROVAL"] = "fail"
                r.findings.append(Finding("DUAL_APPROVAL_MISSING", "high",
                                          f"{eur(amount)} exceeds {eur(c['JE_DUAL_APPROVAL'])} with {len(set(approvers))} independent approver{'s' if len(set(approvers)) != 1 else ''}.",
                                          amount, {"independent_approvers": sorted(set(approvers))}))
        else:
            r.checks["DUAL_APPROVAL"] = "skipped"
        entered = datetime.fromisoformat(je["entered_at"])
        if entered.weekday() >= 5 or not (c["WORK_START"] <= entered.hour < c["WORK_END"]):
            r.checks["BUSINESS_HOURS"] = "fail"
            when = entered.strftime("%A %d %B at %H:%M")
            r.findings.append(Finding("OUT_OF_HOURS", "medium", f"Entered on {when}.", amount, {"entered_at": je["entered_at"]}))
        if je["source"] in ("Manual", "Accrual") and amount >= c["JE_ROUND_MIN"] and round(amount, 2) % 1000 == 0:
            r.checks["ROUND_AMOUNT"] = "fail"
            r.findings.append(Finding("ROUND_AMOUNT", "low", f"Round-sum manual entry of {eur(amount)}.", amount))
        if not je["support_attached"] and amount > c["JE_SUPPORT"]:
            r.checks["SUPPORT"] = "fail"
            r.findings.append(Finding("NO_SUPPORT", "medium", f"No support attached to a {eur(amount)} journal.", amount))
        breaches = []
        for l in je["lines"]:
            cls = self.accounts[l["account"]]["class"]
            if cls in self.authorised and je["prepared_by"] not in self.authorised[cls]:
                breaches.append({"account": l["account"], "class": cls})
        if breaches:
            r.checks["SENSITIVE_ACCESS"] = "fail"
            names = ", ".join(sorted({f"{b['class'].lower()} ({b['account']})" for b in breaches}))
            r.findings.append(Finding("SENSITIVE_ACCOUNT", "high", f"{je['prepared_by']} is not authorised to post to {names}.", amount,
                                      {"breaches": breaches}))
        hits = scan_for_injection(je["description"])
        if hits:
            r.checks["INJECTION"] = "fail"
            r.findings.append(Finding("PROMPT_INJECTION", "high", "Journal description contains instructions aimed at an AI reviewer. Text withheld from the model.",
                                      amount, {"patterns": hits}))
        return r

    # ------------------------------------------------------------- flux
    def flux_figures(self, f: dict) -> dict:
        acct = self.accounts[f["account"]]
        revenue = acct["class"] == "Revenue"
        vp, vb = round(f["current"] - f["prior"], 2), round(f["current"] - f["budget"], 2)
        pp = vp / abs(f["prior"]) if f["prior"] else None
        pb = vb / abs(f["budget"]) if f["budget"] else None
        return {"var_prior": vp, "pct_prior": pp, "var_budget": vb, "pct_budget": pb,
                "favourable_prior": (vp > 0) == revenue, "favourable_budget": (vb > 0) == revenue}

    def _breach(self, var: float, pct: float | None) -> bool:
        return abs(var) >= self.cfg["FLUX_ABS"] and (pct is None or abs(pct) >= self.cfg["FLUX_PCT"])

    def evaluate_flux(self, f: dict) -> ItemResult:
        r = ItemResult(f"FLX-{f['account']}", "flux", {k: "pass" for k in CHECK_LABELS["flux"]})
        x = self.flux_figures(f)
        sev = lambda v: "high" if abs(v) >= 4 * self.cfg["FLUX_ABS"] else "medium"
        pct = lambda p: "n/a" if p is None else f"{p * 100:+.1f}%"
        if self._breach(x["var_prior"], x["pct_prior"]):
            r.checks["PRIOR_VARIANCE"] = "fail"
            r.findings.append(Finding("FLUX_PRIOR", sev(x["var_prior"]),
                                      f"{'Up' if x['var_prior'] > 0 else 'Down'} {eur(abs(x['var_prior']))} ({pct(x['pct_prior'])}) against {self.data['company']['prior_label']}, {'favourable' if x['favourable_prior'] else 'adverse'}.",
                                      abs(x["var_prior"]), x))
        if self._breach(x["var_budget"], x["pct_budget"]):
            r.checks["BUDGET_VARIANCE"] = "fail"
            r.findings.append(Finding("FLUX_BUDGET", sev(x["var_budget"]),
                                      f"{'Above' if x['var_budget'] > 0 else 'Below'} budget by {eur(abs(x['var_budget']))} ({pct(x['pct_budget'])}), {'favourable' if x['favourable_budget'] else 'adverse'}.",
                                      abs(x["var_budget"]), x))
        return r

    # ---------------------------------------------------------- accruals
    @staticmethod
    def accrual_estimate(a: dict) -> float:
        if a["type"] != "Recurring cost":
            return a["value"]
        if a.get("contract_amount"):
            return float(a["contract_amount"])
        return round(sum(a["history"]) / len(a["history"]), 2) if a["history"] else 0.0

    def manual_accruals_for(self, vendor: str) -> list[dict]:
        return [j for j in self.data["journals"]
                if j.get("vendor") == vendor and any(l["account"] == "2100" and l["credit"] > 0 for l in j["lines"])]

    def evaluate_accrual(self, a: dict) -> ItemResult:
        r = ItemResult(a["accrual_id"], "accrual", {k: "skipped" for k in CHECK_LABELS["accrual"]})
        est = self.accrual_estimate(a)
        if a["type"] == "Recurring cost":
            if a["invoice_received"]:
                r.checks["INVOICE_RECEIVED"] = "pass"
                return r
            r.checks["INVOICE_RECEIVED"] = "fail"
            booked = self.manual_accruals_for(a["vendor"])
            if booked:
                r.checks["ALREADY_ACCRUED"] = "fail"
                r.findings.append(Finding("DUPLICATE_ACCRUAL", "high",
                                          f"{booked[0]['je_id']} already accrues {a['vendor']}. Posting the proposal would double count {eur(est)}.",
                                          est, {"journals": [j["je_id"] for j in booked], "estimate": est}))
            else:
                r.checks["ALREADY_ACCRUED"] = "pass"
                r.findings.append(Finding("ACCRUAL_REQUIRED", "medium" if est >= self.cfg["FLUX_ABS"] else "low",
                                          f"No {a['vendor']} invoice for November. Estimated accrual {eur(est)} ({a['basis'].lower()}).",
                                          est, {"estimate": est, "basis": a["basis"]}))
        else:
            age = (self.period_end - _d(a["received_on"])).days
            if age > self.cfg["GRNI_STALE_DAYS"]:
                r.checks["RECEIPT_AGE"] = "fail"
                r.findings.append(Finding("STALE_GRNI", "medium", f"{a['grn']} received {age} days ago and still not invoiced.", est,
                                          {"age_days": age}))
            else:
                r.checks["RECEIPT_AGE"] = "pass"
        return r

    # --------------------------------------------------------------- all
    def run(self) -> list[ItemResult]:
        d = self.data
        results = ([self.evaluate_task(t) for t in d["tasks"]] + [self.evaluate_rec(x) for x in d["reconciliations"]]
                   + [self.evaluate_journal(j) for j in d["journals"]] + [self.evaluate_flux(f) for f in d["flux"]]
                   + [self.evaluate_accrual(a) for a in d["accruals"]])
        for r in results:      # most severe first; the sort is stable, so equal severities keep rule order
            r.findings.sort(key=lambda f: -SEVERITY_RANK[f.severity])
        return results
