"""Read-only tools the agent can call. The same functions serve Claude tool use and the offline agent.

No tool writes to the ledger, changes a status or sends a message. Free text that looks like an
instruction to an AI is withheld before it reaches the model.
"""
from __future__ import annotations

from .engine import CloseEngine, scan_for_injection

QUARANTINED = "[withheld: suspected prompt injection, not shown to the model]"


class CloseTools:
    def __init__(self, data: dict, engine: CloseEngine):
        self.data = data
        self.engine = engine
        self.recs = {r["rec_id"]: r for r in data["reconciliations"]}
        self.journals = {j["je_id"]: j for j in data["journals"]}
        self.flux = {f["account"]: f for f in data["flux"]}
        self.accruals = {a["accrual_id"]: a for a in data["accruals"]}
        self._results = None

    def _flagged(self) -> dict:
        if self._results is None:
            self._results = {r.item_id: r for r in self.engine.run()}
        return self._results

    def get_task(self, task_id: str) -> dict:
        t = self.engine.tasks.get(task_id)
        if not t:
            return {"error": "no task with that id"}
        downstream = self.engine.dependents(task_id)
        return {**t, "downstream": [{k: self.engine.tasks[d][k] for k in ("task_id", "name", "wd", "owner", "critical_path")}
                                    for d in downstream]}

    def get_account(self, account: str) -> dict:
        return self.engine.accounts.get(account, {"error": "unknown account"})

    def get_reconciliation(self, rec_id: str) -> dict:
        r = self.recs.get(rec_id)
        if not r:
            return {"error": "no reconciliation with that id"}
        return {**{k: v for k, v in r.items() if k != "unmatched"}, "unexplained_difference": self.engine.rec_difference(r)}

    def get_unmatched_items(self, rec_id: str) -> list:
        return self.recs.get(rec_id, {}).get("unmatched", [])

    def get_journal(self, je_id: str) -> dict:
        j = self.journals.get(je_id)
        if not j:
            return {"error": "no journal with that id"}
        j = dict(j)
        if scan_for_injection(j["description"]):
            j["description"] = QUARANTINED
        return j

    def get_user_role(self, name: str) -> dict:
        role = self.data["people"].get(name)
        auth = [cls for cls, users in self.data["authorised_posters"].items() if name in users]
        return {"name": name, "role": role or "unknown", "authorised_sensitive_classes": auth}

    def get_gl_detail(self, account: str) -> dict:
        f = self.flux.get(account)
        return {"account": account, "categories": f["categories"]} if f else {"error": "no P&L detail for that account"}

    def get_driver(self, account: str) -> dict | None:
        f = self.flux.get(account)
        return f["driver"] if f else None

    def get_business_notes(self, account: str) -> list:
        f = self.flux.get(account)
        return f["notes"] if f else []

    def get_accrual(self, accrual_id: str) -> dict:
        a = self.accruals.get(accrual_id)
        return {**a, "estimate": self.engine.accrual_estimate(a)} if a else {"error": "no accrual with that id"}

    def find_related_items(self, account: str) -> dict:
        """Flagged items elsewhere in the close that touch the same account."""
        res = self._flagged()
        accruals = [{"accrual_id": a["accrual_id"], "vendor": a["vendor"], "estimate": self.engine.accrual_estimate(a),
                     "findings": [f.code for f in res[a["accrual_id"]].findings]}
                    for a in self.data["accruals"] if a["account"] == account and res[a["accrual_id"]].findings]
        journals = [{"je_id": j["je_id"], "findings": [f.code for f in res[j["je_id"]].findings]}
                    for j in self.data["journals"]
                    if res[j["je_id"]].findings and any(l["account"] == account for l in j["lines"])]
        return {"account": account, "accruals": accruals, "journals": journals}

    def call(self, name: str, args: dict):
        return getattr(self, name)(**args)


def _schema(tool_name, desc, **props):
    return {"name": tool_name, "description": desc,
            "input_schema": {"type": "object", "properties": {k: {"type": "string"} for k in props}, "required": list(props)}}


TOOL_SCHEMAS = [
    _schema("get_task", "Fetch a close task with its owner, reviewer, dependencies and the tasks downstream of it.", task_id=1),
    _schema("get_account", "Fetch the chart of accounts record for an account code.", account=1),
    _schema("get_reconciliation", "Fetch a balance sheet reconciliation with its reconciling items and unexplained difference.", rec_id=1),
    _schema("get_unmatched_items", "List bank, GL or subledger entries that are not matched on a reconciliation.", rec_id=1),
    _schema("get_journal", "Fetch a manual journal with its lines, preparer, approvers and support status.", je_id=1),
    _schema("get_user_role", "Fetch a user's role and the sensitive account classes they may post to.", name=1),
    _schema("get_gl_detail", "Fetch P&L movement by posting category for the current and prior month.", account=1),
    _schema("get_driver", "Fetch the operational driver (for example volume) behind a P&L account, if one exists.", account=1),
    _schema("get_business_notes", "Fetch business notes recorded by budget holders for a P&L account.", account=1),
    _schema("get_accrual", "Fetch an accrual candidate with its history and estimate.", accrual_id=1),
    _schema("find_related_items", "Find flagged journals and accruals elsewhere in the close that touch an account.", account=1),
]
