"""Recorded results of a finished stage must be consistent with Valve's rules.

Replays each finished stage's event file through the rules engine: every
recorded match must be a pairing the engine produces from the earlier
results, the BO1/BO3 format must follow the stage's format, the final
records must match, and the final tiebreak order must give the next stage's
seeds 9-16 (with the same lineups).
"""
import json
from pathlib import Path

import pytest

from pickem.swiss import RECORD_CODE, SwissState, is_best_of_three

ROOT = Path(__file__).resolve().parents[1]
EVENTS = ROOT / "data/events"
LABEL = {3: "3-0", 2: "3-1", 1: "3-2", -1: "2-3", -2: "1-3", -3: "0-3"}
FINISHED = [("singapore-2026-stage1.json", "singapore-2026-stage2.json"),
            ("singapore-2026-stage2.json", "singapore-2026-stage3.json")]


def load(name):
    return json.loads((EVENTS / name).read_text(encoding="utf-8"))


def replay(event):
    teams = sorted(event["teams"], key=lambda t: t["seed"])
    idx = {t["name"]: i for i, t in enumerate(teams)}
    key = lambda m: frozenset((idx[m["a"]], idx[m["b"]]))
    winner_of = {key(m): idx[m["winner"]] for m in event["completed_matches"]}
    best_of = {key(m): m["best_of"] for m in event["completed_matches"]}
    by_round = {}
    for m in event["completed_matches"]:
        by_round.setdefault(m["round"], set()).add(key(m))
    all_bo3 = event.get("format") == "all_bo3"
    s = SwissState()
    while not s.is_finished():
        rnd = s.rounds_played + 1
        pairs = s.next_pairings()
        assert {frozenset(p) for p in pairs} == by_round[rnd], f"round {rnd} pairings differ"
        for a, b in pairs:
            k = frozenset((a, b))
            expected = 3 if all_bo3 or is_best_of_three(s.wins[a], s.losses[a]) else 1
            assert best_of[k] == expected, f"format of round {rnd} match {k}"
            w = winner_of[k]
            s.record_result(w, b if w == a else a)
        s.rounds_played += 1
    return teams, s


@pytest.mark.parametrize("finished,_next", FINISHED)
def test_results_follow_the_rules(finished, _next):
    event = load(finished)
    teams, s = replay(event)
    records = {}
    for i, t in enumerate(teams):
        records.setdefault(LABEL[RECORD_CODE[(s.wins[i], s.losses[i])]], set()).add(t["name"])
    assert records == {k: set(v) for k, v in event["final_records"].items()}


@pytest.mark.parametrize("finished,next_stage", FINISHED)
def test_next_stage_seeds_9_to_16_follow_final_seeding(finished, next_stage):
    teams, s = replay(load(finished))
    advanced = [i for i in range(16) if s.wins[i] == 3]
    # Rulebook "Mid-stage Seed Calculation": record, then Difficulty Score, then initial seed.
    order = sorted(advanced, key=lambda i: (-(s.wins[i] - s.losses[i]), -s.buchholz(i), i))
    by_seed = {t["seed"]: t for t in load(next_stage)["teams"]}
    assert [by_seed[9 + k]["name"] for k in range(8)] == [teams[i]["name"] for i in order]
    for k, i in enumerate(order):  # teams carry their lineup into the next stage
        assert by_seed[9 + k]["roster"] == teams[i]["roster"]
