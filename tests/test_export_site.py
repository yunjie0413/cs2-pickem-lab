"""The website's data export (scripts/export_site_data.py) produces what the site expects."""
import importlib.util
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
needs_data = pytest.mark.skipif(not (ROOT / "data/processed/model_v1.json").exists(),
                                reason="needs data/processed (fetch_vrs.py, build_matches.py, fit_final_only.py)")


def load_exporter():
    spec = importlib.util.spec_from_file_location("export_site_data", ROOT / "scripts/export_site_data.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@needs_data
def test_export_stage3():
    d = load_exporter().export_stage(ROOT / "data/events/singapore-2026-stage3.json")
    assert d["format"] == "all_bo3" and len(d["teams"]) == 16
    assert [t["seed"] for t in d["teams"]] == list(range(1, 17))
    assert all(t["found"] for t in d["teams"])
    for m in ("model_v1", "baseline"):
        for key in ("p_bo1", "p_bo3"):
            p = d["methods"][m][key]
            for i in range(16):
                for j in range(16):
                    assert abs(p[i][j] + p[j][i] - 1) < 1e-5
    json.dumps(d)  # serialisable


def test_committed_site_data_is_consistent():
    manifest = json.loads((ROOT / "site/data/manifest.json").read_text(encoding="utf-8"))
    ids = [s["id"] for s in manifest["stages"]]
    assert manifest["current"] in ids
    for s in manifest["stages"]:
        d = json.loads((ROOT / "site/data" / s["file"]).read_text(encoding="utf-8"))
        event = json.loads((ROOT / "data/events" / f"{s['id']}.json").read_text(encoding="utf-8"))
        assert [t["name"] for t in d["teams"]] == [t["name"] for t in sorted(event["teams"], key=lambda t: t["seed"])]
        assert len(d["completed_matches"]) == len(event.get("completed_matches", []))
