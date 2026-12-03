"""Excel template export and import. The browser app reads the same layout with SheetJS.

One sheet per close data set, one row per record (journals and reconciliation items are one row per line).
Reference data (chart of accounts, users and posting authorisations) stays with the application.
"""
from __future__ import annotations

from pathlib import Path

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.utils import get_column_letter

from .data_gen import ACCOUNTS, AUTHORISED_POSTERS, CALENDAR, COMPANY, PEOPLE

SHEETS = {
    "Tasks": ["task_id", "wd", "area", "name", "owner", "reviewer", "depends_on", "status", "completed_on", "critical_path"],
    "Reconciliations": ["rec_id", "account", "support_label", "gl_balance", "support_balance", "preparer", "reviewer", "status",
                        "due_wd", "notes", "fx_currency", "fx_balance", "booked_rate", "closing_rate"],
    "ReconItems": ["rec_id", "kind", "ref", "date", "description", "amount", "side", "account"],
    "Journals": ["je_id", "posting_date", "entered_at", "source", "description", "prepared_by", "approved_by", "support_attached",
                 "vendor", "line", "account", "cost_centre", "debit", "credit"],
    "PnL": ["account", "prior", "current", "budget", "driver_label", "driver_unit", "driver_prior", "driver_current", "rate_label", "notes"],
    "PnLDetail": ["account", "category", "prior", "current"],
    "Accruals": ["accrual_id", "type", "vendor", "account", "description", "history", "contract_amount", "invoice_received",
                 "invoice_amount", "basis", "grn", "received_on", "value"],
}
README = [
    "R2R Control Centre data template",
    "Fill one sheet per data set. Keep the column headers exactly as they are.",
    "Dates use YYYY-MM-DD; entry times use YYYY-MM-DD HH:MM. Lists (depends_on, approved_by, history) are comma separated; notes use |.",
    "Yes or no columns accept Y or N. Amounts are in EUR; liabilities and credits on balance sheet accounts are negative.",
    "ReconItems kind is reconciling (explains the difference), open (composition of the balance) or unmatched (not yet in the GL or subledger).",
    "Account codes must exist in the chart of accounts sheet. The data is synthetic.",
]
YN = lambda b: "Y" if b else "N"
FROM_YN = lambda v: str(v).strip().upper() in ("Y", "YES", "TRUE", "1")


def _rows(data: dict) -> dict[str, list[list]]:
    out = {k: [] for k in SHEETS}
    for t in data["tasks"]:
        out["Tasks"].append([t["task_id"], t["wd"], t["area"], t["name"], t["owner"], t["reviewer"], ", ".join(t["depends_on"]),
                             t["status"], t["completed_on"] or "", YN(t["critical_path"])])
    for r in data["reconciliations"]:
        fx = r.get("fx") or {}
        out["Reconciliations"].append([r["rec_id"], r["account"], r["support_label"], r["gl_balance"], r["support_balance"], r["preparer"],
                                       r["reviewer"], r["status"], r["due_wd"], r["notes"], fx.get("currency", ""),
                                       fx.get("currency_balance", ""), fx.get("booked_rate", ""), fx.get("closing_rate", "")])
        for kind, key in (("reconciling", "reconciling_items"), ("open", "open_items"), ("unmatched", "unmatched")):
            for i in r[key]:
                out["ReconItems"].append([r["rec_id"], kind, i.get("ref", ""), i["date"], i["description"], i["amount"],
                                          i.get("side", ""), i.get("account", "")])
    for j in data["journals"]:
        for l in j["lines"]:
            out["Journals"].append([j["je_id"], j["posting_date"], j["entered_at"], j["source"], j["description"], j["prepared_by"],
                                    ", ".join(j["approved_by"]), YN(j["support_attached"]), j.get("vendor") or "", l["line"],
                                    l["account"], l["cost_centre"], l["debit"], l["credit"]])
    for f in data["flux"]:
        d = f["driver"] or {}
        out["PnL"].append([f["account"], f["prior"], f["current"], f["budget"], d.get("label", ""), d.get("unit", ""), d.get("prior", ""),
                           d.get("current", ""), d.get("rate_label", ""), " | ".join(f["notes"])])
        for c in f["categories"]:
            out["PnLDetail"].append([f["account"], c["category"], c["prior"], c["current"]])
    for a in data["accruals"]:
        out["Accruals"].append([a["accrual_id"], a["type"], a["vendor"], a["account"], a["description"],
                                ", ".join(str(h) for h in a.get("history", [])), a.get("contract_amount") or "",
                                YN(a.get("invoice_received")) if a["type"] == "Recurring cost" else "", a.get("invoice_amount") or "",
                                a.get("basis", ""), a.get("grn", ""), a.get("received_on", ""), a.get("value", "")])
    return out


def export_template(data: dict, path: Path) -> None:
    wb = Workbook()
    ws = wb.active
    ws.title = "Read me"
    for i, line in enumerate(README, 1):
        ws.cell(i, 1, line).font = Font(bold=i == 1, size=13 if i == 1 else 11)
    ws.column_dimensions["A"].width = 120
    head = PatternFill("solid", fgColor="1B2A4A")
    rows = _rows(data)
    for name, cols in SHEETS.items():
        s = wb.create_sheet(name)
        s.append(cols)
        for c in s[1]:
            c.font = Font(bold=True, color="FFFFFF")
            c.fill = head
        for r in rows[name]:
            s.append(r)
        for i, col in enumerate(cols, 1):
            width = max(len(col), *(len(str(r[i - 1])) for r in rows[name])) if rows[name] else len(col)
            s.column_dimensions[get_column_letter(i)].width = min(60, width + 2)
        s.freeze_panes = "A2"
    coa = wb.create_sheet("Chart of accounts")
    coa.append(["account", "name", "statement", "class", "owner"])
    for a in ACCOUNTS:
        coa.append(list(a))
    path.parent.mkdir(parents=True, exist_ok=True)
    wb.save(path)


def _num(v, default=0.0):
    if v in (None, ""):
        return default
    return float(v)


def read_workbook(path: Path) -> dict:
    """Load a filled template into the data structure the engine expects."""
    wb = load_workbook(path, data_only=True)

    def sheet(name):
        if name not in wb.sheetnames:
            return []
        rows = list(wb[name].iter_rows(values_only=True))
        cols = [str(c).strip() for c in rows[0]]
        return [dict(zip(cols, r, strict=False)) for r in rows[1:] if any(v not in (None, "") for v in r)]

    s = lambda v: "" if v is None else str(v).strip()
    tasks = [{"task_id": s(r["task_id"]), "wd": int(r["wd"]), "due_date": CALENDAR[str(int(r["wd"]))], "area": s(r["area"]),
              "name": s(r["name"]), "owner": s(r["owner"]), "reviewer": s(r["reviewer"]),
              "depends_on": [d.strip() for d in s(r["depends_on"]).split(",") if d.strip()], "status": s(r["status"]),
              "completed_on": s(r["completed_on"])[:10] or None, "critical_path": FROM_YN(r["critical_path"])} for r in sheet("Tasks")]
    items = sheet("ReconItems")
    recs = []
    for r in sheet("Reconciliations"):
        mine = [i for i in items if s(i["rec_id"]) == s(r["rec_id"])]
        pick = lambda kind, mine=mine: [{"ref": s(i["ref"]), "date": s(i["date"])[:10], "description": s(i["description"]), "amount": _num(i["amount"]),
                              **({"side": s(i["side"]), "account": s(i["account"])} if kind == "unmatched" else {})}
                             for i in mine if s(i["kind"]) == kind]
        fx = ({"currency": s(r["fx_currency"]), "currency_balance": _num(r["fx_balance"]), "booked_rate": _num(r["booked_rate"]),
               "closing_rate": _num(r["closing_rate"])} if s(r.get("fx_currency")) else None)
        recs.append({"rec_id": s(r["rec_id"]), "account": s(r["account"]), "support_label": s(r["support_label"]),
                     "gl_balance": _num(r["gl_balance"]), "support_balance": _num(r["support_balance"]),
                     "reconciling_items": pick("reconciling"), "open_items": pick("open"), "unmatched": pick("unmatched"),
                     "preparer": s(r["preparer"]), "reviewer": s(r["reviewer"]), "status": s(r["status"]),
                     "due_wd": int(r["due_wd"]), "due_date": CALENDAR[str(int(r["due_wd"]))], "fx": fx, "notes": s(r["notes"])})
    journals: dict[str, dict] = {}
    for r in sheet("Journals"):
        j = journals.setdefault(s(r["je_id"]), {
            "je_id": s(r["je_id"]), "posting_date": s(r["posting_date"])[:10], "entered_at": s(r["entered_at"])[:16],
            "source": s(r["source"]), "description": s(r["description"]), "prepared_by": s(r["prepared_by"]),
            "approved_by": [a.strip() for a in s(r["approved_by"]).split(",") if a.strip()],
            "support_attached": FROM_YN(r["support_attached"]), "vendor": s(r["vendor"]) or None, "lines": []})
        j["lines"].append({"line": int(r["line"]), "account": s(r["account"]), "cost_centre": s(r["cost_centre"]),
                           "debit": _num(r["debit"]), "credit": _num(r["credit"])})
    detail = sheet("PnLDetail")
    flux = []
    for r in sheet("PnL"):
        cats = [{"category": s(c["category"]), "prior": _num(c["prior"]), "current": _num(c["current"])}
                for c in detail if s(c["account"]) == s(r["account"])]
        flux.append({"account": s(r["account"]), "prior": _num(r["prior"]), "current": _num(r["current"]), "budget": _num(r["budget"]),
                     "categories": cats or [{"category": "All postings", "prior": _num(r["prior"]), "current": _num(r["current"])}],
                     "driver": ({"label": s(r["driver_label"]), "unit": s(r["driver_unit"]), "prior": _num(r["driver_prior"]),
                                 "current": _num(r["driver_current"]), "rate_label": s(r["rate_label"])} if s(r["driver_label"]) else None),
                     "notes": [n.strip() for n in s(r["notes"]).split("|") if n.strip()]})
    accruals = []
    for r in sheet("Accruals"):
        base = {"accrual_id": s(r["accrual_id"]), "type": s(r["type"]), "vendor": s(r["vendor"]), "account": s(r["account"]),
                "description": s(r["description"])}
        if base["type"] == "Recurring cost":
            base.update({"history": [float(h) for h in s(r["history"]).split(",") if h.strip()],
                         "contract_amount": _num(r["contract_amount"], None), "invoice_received": FROM_YN(r["invoice_received"]),
                         "invoice_amount": _num(r["invoice_amount"], None), "basis": s(r["basis"]) or "Three-month average"})
        else:
            base.update({"grn": s(r["grn"]), "received_on": s(r["received_on"])[:10], "value": _num(r["value"])})
        accruals.append(base)
    return {"company": {**COMPANY, "name": COMPANY["name"]}, "calendar": CALENDAR, "people": PEOPLE,
            "accounts": [{"account": a, "name": n, "statement": st, "class": c, "owner": o} for a, n, st, c, o in ACCOUNTS],
            "authorised_posters": AUTHORISED_POSTERS, "tasks": tasks, "reconciliations": recs,
            "journals": list(journals.values()), "flux": flux, "accruals": accruals}
