"""Excel template round trip: what the template exports, the importer reads back unchanged."""
from close_copilot.data_gen import build_dataset
from close_copilot.excel_io import export_template, read_workbook
from close_copilot.pipeline import run


def _norm(x):
    if isinstance(x, dict):
        return {k: _norm(v) for k, v in x.items() if not (k == "ref" and v == "")}
    if isinstance(x, list):
        return [_norm(v) for v in x]
    if isinstance(x, (int, float)) and not isinstance(x, bool):
        return round(float(x), 4)
    return x


def test_template_round_trip(tmp_path):
    data = build_dataset()
    path = tmp_path / "close.xlsx"
    export_template(data, path)
    back = read_workbook(path)
    for key in ("tasks", "reconciliations", "journals", "flux", "accruals"):
        assert _norm(back[key]) == _norm(data[key]), key


def test_pipeline_runs_on_an_uploaded_workbook(tmp_path):
    path = tmp_path / "close.xlsx"
    export_template(build_dataset(), path)
    assert run(input_path=path)["kpis"]["queue"] == 42
