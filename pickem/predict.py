"""Model v1 -> BO1/BO3 win probabilities for the teams of an event.

Runs the rating engine over the whole match history with the tuned
parameters, finds each event team by its lineup, and applies the fitted
calibration: the blend of our rating gap and the VRS points gap, then a
scale per format (BO1s are more random than BO3s; see Step 6b).
"""
from __future__ import annotations

import json
import math
from datetime import date
from pathlib import Path

import numpy as np

from .baseline import map_from_bo3
from .data.hltv_recent import hltv_to_valve_names, load_rows, recent_inputs
from .history import load_history
from .model_v1 import LN10_400, Engine, MatchIn, Params

RECENT_FILE = "data/raw/hltv/results_recent.csv"


def load_config(root: Path) -> tuple[Params, dict]:
    cfg = json.loads((root / "data/processed/model_v1.json").read_text(encoding="utf-8"))
    params = Params(**{k: (math.inf if v is None else v) for k, v in cfg["params"].items()})
    return params, cfg


def stage_inputs(event: dict) -> list[MatchIn]:
    """Completed matches of an event file (an earlier stage of the event) as engine inputs.

    In date and round order, winner first. Each team plays under its name in
    Valve's data (org_name) with its event-file lineup, as at the event.
    The LAN flag is set (a Major is LAN) but only matters if LAN weighting
    is switched on, which it isn't in the settled Model v1.
    """
    by_name = {t["name"]: t for t in event["teams"]}
    out = []
    for m in sorted(event.get("completed_matches", []), key=lambda m: (m["date"], m.get("round", 0))):
        w = by_name[m["winner"]]
        loser = by_name[m["b"] if m["winner"] == m["a"] else m["a"]]
        out.append(MatchIn(date.fromisoformat(m["date"]), w.get("org_name", w["name"]),
                           loser.get("org_name", loser["name"]), w["roster"], loser["roster"], True))
    return out


def load_model(root: Path, before: date | None = None, recent_for: list[dict] | None = None,
               extra: list[MatchIn] | None = None) -> tuple[Engine, dict]:
    """Engine with every past match processed (only matches before `before`, if given, for backtests).

    recent_for: event-file teams. If given and the local HLTV results file
    exists, their matches newer than Valve's match list are processed too
    (Step 9b); what was used and skipped is in cfg["recent"].
    extra: further matches processed last, in date order, e.g. the results of
    earlier stages of the same event (stage_inputs); counted in cfg["extra"].
    """
    params, cfg = load_config(root)
    h = load_history(root, use_hltv=cfg.get("hltv_links", 0) > 0)
    eng = Engine(params, h.regions, h.players)
    inputs = [m for m in h.inputs if before is None or m.date < before]
    path = root / RECENT_FILE
    if recent_for is not None and path.exists():
        valve_names = {m.winner for m in h.matches} | {m.loser for m in h.matches}
        rec = recent_inputs(load_rows(path), recent_for, hltv_to_valve_names(h.links, h.matches), valve_names,
                            after=h.matches[-1].date)
        rec.inputs = [m for m in rec.inputs if before is None or m.date < before]
        inputs += rec.inputs
        cfg["recent"] = rec
    if extra:
        used = sorted((m for m in extra if before is None or m.date < before), key=lambda m: m.date)
        inputs += used
        cfg["extra"] = len(used)
    eng.run(inputs)
    return eng, cfg


def team_state(eng: Engine, name: str, roster: list[str], on: date) -> dict:
    """Effective rating, volatility and match count of an event team on a date.

    If the event roster differs from the team's latest lineup (a new signing
    or a stand-in), the player-rating adjustment is applied as in the engine.
    """
    lineup = frozenset(p.lower() for p in roster)
    tid, _ = eng.find(name, lineup)
    mu = eng.mean()
    if tid is None:
        return {"rating": mu, "vol": 0.0, "n": 0, "found": False}
    t = eng.teams[tid]
    rating = t.rating
    if t.last is not None and math.isfinite(eng.p.decay_days):
        rating = mu + (rating - mu) * math.exp(-max((on - t.last).days, 0) / eng.p.decay_days)
    roster_adj = eng.p.roster_skill * eng.skill_change(tid, lineup, name, on)
    region = eng.region_of(t)
    offset = eng.region_offset[region] if region else 0.0
    return {"rating": rating + roster_adj + offset, "vol": t.vol, "n": t.n, "played": t.played, "found": True,
            "matched_as": t.name, "last_match": t.last, "roster_adj": roster_adj,
            "joined": sorted(lineup - t.lineup) if t.lineup else [],
            "left": sorted(t.lineup - lineup) if t.lineup else []}


def event_matrices(eng: Engine, cfg: dict, teams: list[dict], on: date, bo3_scale: float = 1.0,
                   bo1_scale: float | None = None) -> tuple[np.ndarray, np.ndarray, list[dict]]:
    """(p_bo1, p_bo3, team states). teams: event-file entries in seed order.

    BO3: sigmoid(bo3_scale x blend logit), the blend (own rating gap + VRS
    points gap) as fitted on past matches of all formats. BO1: by default
    from the BO3 probability, assuming independent maps (Step 6b found this
    fits past BO1s as well as BO1s' own scale does); or sigmoid(bo1_scale x
    blend) if bo1_scale is given.
    """
    logit, states = event_logits(eng, cfg, teams, on)
    n = len(teams)
    p1, p3 = np.full((n, n), 0.5), np.full((n, n), 0.5)
    for i in range(n):
        for j in range(n):
            if i == j:
                continue
            p3[i, j] = 1 / (1 + math.exp(-bo3_scale * logit[i, j]))
            p1[i, j] = (map_from_bo3(p3[i, j]) if bo1_scale is None
                        else 1 / (1 + math.exp(-bo1_scale * logit[i, j])))
    return p1, p3, states


def event_logits(eng: Engine, cfg: dict, teams: list[dict], on: date) -> tuple[np.ndarray, list[dict]]:
    """(blend logit matrix before the format scale, team states). teams: event-file entries in seed order."""
    # org_name: the name in Valve's data when the team plays under another name at this event
    states = [team_state(eng, t.get("org_name", t["name"]), t["roster"], on) for t in teams]
    n = len(teams)
    logit = np.zeros((n, n))
    w_own, w_vrs = cfg["blend"]["own"], cfg["blend"]["vrs"]
    for i in range(n):
        for j in range(n):
            if i != j:
                si, sj = states[i], states[j]
                z = LN10_400 * (si["rating"] - sj["rating"]) * math.exp(-(si["vol"] + sj["vol"]))
                v = LN10_400 * (teams[i]["vrs_points"] - teams[j]["vrs_points"])
                logit[i, j] = w_own * z + w_vrs * v
    return logit, states
