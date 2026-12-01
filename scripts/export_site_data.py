"""Export stage data for the website (site/data/).

For every event file given (default: all PGL Major Singapore 2026 stages), writes
site/data/<event-file-stem>.json with the teams, the results so far, and the
inputs of each prediction method; and site/data/manifest.json listing the
stages, with the current one (the first stage without final results).

The website simulates the stage and searches ballots in the browser; it needs
only these files. Model v1's probabilities are computed here, by the same code
as scripts/run_stage.py (ratings include earlier stages' results and, on the
PC, the HLTV results file), and stored as matrices; the team ratings and blend
settings are stored too, so the site's "Custom" method can recompute them
after the user edits a rating.

Usage:
    python scripts/export_site_data.py
    python scripts/export_site_data.py data/events/singapore-2026-stage3.json
"""
from __future__ import annotations

import argparse
import json
import math
import sys
from datetime import date, datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pickem.baseline import elo_probability, map_from_bo3, matrices_from_points  # noqa: E402
from pickem.model_v1 import LN10_400  # noqa: E402
from pickem.predict import event_matrices, load_model, stage_inputs  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "site/data"
BASELINE_SCALE = 1100.0  # fitted in Step 5
DEFAULT_EVENTS = ["singapore-2026-stage1.json", "singapore-2026-stage2.json", "singapore-2026-stage3.json"]


def rounded(m) -> list[list[float]]:
    return [[round(float(x), 6) for x in row] for row in m]


def export_stage(path: Path) -> dict:
    event = json.loads(path.read_text(encoding="utf-8"))
    teams = sorted(event["teams"], key=lambda t: t["seed"])
    prev = [json.loads((ROOT / p).read_text(encoding="utf-8")) for p in event.get("previous_stages", [])]
    extra = [m for e in prev for m in stage_inputs(e)]
    recent_for = {t["name"]: t for e in prev for t in e["teams"]}
    recent_for.update({t["name"]: t for t in teams})
    eng, cfg = load_model(ROOT, recent_for=list(recent_for.values()), extra=extra)
    bo_path = ROOT / "data/processed/bo_scales.json"
    bo3_scale = json.loads(bo_path.read_text(encoding="utf-8"))["bo3_scale"] if bo_path.exists() else 1.0
    on = date.fromisoformat(event["start_date"])
    p1, p3, states = event_matrices(eng, cfg, teams, on, bo3_scale=bo3_scale)
    b1, b3 = matrices_from_points([t["vrs_points"] for t in teams], scale=BASELINE_SCALE)

    rec = cfg.get("recent")
    notes = [
        f"Ratings use Valve's match list up to {last_valve_match()} (its newest VRS snapshot).",
        f"Earlier stages of this event: {cfg.get('extra', 0)} matches.",
        (f"HLTV results newer than Valve's list: {len(rec.inputs)} matches." if rec is not None
         else "HLTV results newer than Valve's list: not available where this file was made."),
    ]
    out_teams = []
    for t, s in zip(teams, states):
        entry = {k: t[k] for k in ("seed", "name", "roster", "vrs_global_rank", "vrs_points") if k in t}
        if "org_name" in t:
            entry["org_name"] = t["org_name"]
        for k in ("stage1_record", "stage2_record"):
            if k in t:
                entry[k] = t[k]
        entry["invited"] = bool(t.get("invited", False))
        entry["rating"] = round(float(s["rating"]), 2)
        entry["vol"] = round(float(s.get("vol", 0.0)), 6)
        entry["found"] = bool(s["found"])
        if s["found"]:
            entry["matched_as"] = s["matched_as"]
            entry["played"] = int(s["played"])
            entry["last_match"] = str(s["last_match"])
        out_teams.append(entry)

    return {
        "id": path.stem,
        "event": event["event"],
        "stage": event["stage"],
        "status": event.get("status", ""),
        "dates": event.get("dates", ""),
        "start_date": event["start_date"],
        "format": event.get("format", "valve"),
        "format_note": event.get("format_note", ""),
        "rules": {"perfect": 2, "advance": 6, "winless": 2, "threshold": 5, "advance_includes_perfect": False},
        "teams": out_teams,
        "completed_matches": [{k: m[k] for k in ("round", "a", "b", "winner", "best_of", "score") if k in m}
                              for m in event.get("completed_matches", [])],
        "final_records": event.get("final_records"),
        "methods": {
            "model_v1": {
                "label": "Model v1",
                "description": model_description(
                    cfg, bo3_scale,
                    valve_match_count() + cfg.get("extra", 0) + (len(rec.inputs) if rec is not None else 0)),
                "p_bo1": rounded(p1), "p_bo3": rounded(p3),
                "params": {"blend_own": cfg["blend"]["own"], "blend_vrs": cfg["blend"]["vrs"],
                           "bo3_scale": bo3_scale, "ln10_400": LN10_400},
            },
            "baseline": {
                "label": "VRS points",
                "description": vrs_description(),
                "p_bo1": rounded(b1), "p_bo3": rounded(b3),
                "params": {"scale": BASELINE_SCALE},
            },
        },
        "data_notes": notes,
        "sources": event.get("verification_notes", []) + event.get("results_sources", []),
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC"),
    }


def _examples(bo3_chance) -> str:
    parts = []
    for gap in (100, 200):
        q = bo3_chance(gap)
        parts.append(f"{gap} points ahead wins {q:.0%} of BO3s and {map_from_bo3(q):.0%} of BO1s")
    return "; ".join(parts)


def model_description(cfg: dict, bo3_scale: float, n_matches: int) -> str:
    w = cfg["blend"]["own"]
    chance = lambda gap: 1 / (1 + math.exp(-bo3_scale * w * LN10_400 * gap))
    return (f"Our own rating for every team, from replaying {n_matches:,} past matches in date order (the winner "
            f"takes rating points from the loser, more for an upset), including this Major's earlier stages. "
            f"With equal VRS points, a team {_examples(chance)}.")


def vrs_description() -> str:
    chance = lambda gap: elo_probability(gap, 0, BASELINE_SCALE)
    return (f"Valve's own VRS ranking points only, on an Elo curve refitted to past top-50 matches "
            f"(scale {BASELINE_SCALE:g}): a team {_examples(chance)}.")


def valve_match_count() -> int:
    """Matches in data/processed/matches.csv (one header line)."""
    return len((ROOT / "data/processed/matches.csv").read_text(encoding="utf-8").strip().splitlines()) - 1


def last_valve_match() -> str:
    """Date of the newest match in data/processed/matches.csv (sorted by date)."""
    lines = (ROOT / "data/processed/matches.csv").read_text(encoding="utf-8").strip().splitlines()
    return lines[-1].split(",", 1)[0]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("events", nargs="*", type=Path)
    args = ap.parse_args()
    paths = args.events or [ROOT / "data/events" / n for n in DEFAULT_EVENTS]
    OUT.mkdir(parents=True, exist_ok=True)
    stages = []
    for path in paths:
        data = export_stage(path)
        (OUT / f"{data['id']}.json").write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")),
                                                encoding="utf-8")
        finished = data["final_records"] is not None
        stages.append({"id": data["id"], "label": f"{data['event']} · {data['stage']}",
                       "finished": finished, "start_date": data["start_date"], "file": f"{data['id']}.json"})
        print(f"wrote site/data/{data['id']}.json ({'finished' if finished else 'upcoming or in progress'})")
    current = next((s["id"] for s in stages if not s["finished"]), stages[-1]["id"])
    manifest = {"current": current, "stages": stages,
                "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")}
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"wrote site/data/manifest.json (current: {current})")


if __name__ == "__main__":
    main()
