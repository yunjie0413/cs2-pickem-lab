"""Recorded results of a finished stage must be consistent with Valve's rules.

Replays data/events/singapore-2026-stage1.json through the rules engine:
every recorded match must be a pairing the engine produces from the earlier
results, the BO1/BO3 format must follow the rules, the final records must
match, and the final tiebreak order must give the Stage 2 seeds 9-16.
"""
import json
from pathlib import Path

from pickem.swiss import RECORD_CODE, SwissState, is_best_of_three

ROOT = Path(__file__).resolve().parents[1]
STAGE1 = ROOT / "data/events/singapore-2026-stage1.json"
STAGE2 = ROOT / "data/events/singapore-2026-stage2.json"
LABEL = {3: "3-0", 2: "3-1", 1: "3-2", -1: "2-3", -2: "1-3", -3: "0-3"}


def replay(event):
    teams = sorted(event["teams"], key=lambda t: t["seed"])
    idx = {t["name"]: i for i, t in enumerate(teams)}
    winner_of = {frozenset((idx[m["a"]], idx[m["b"]])): idx[m["winner"]] for m in event["completed_matches"]}
    by_round = {}
    for m in event["completed_matches"]:
        by_round.setdefault(m["round"], set()).add(frozenset((idx[m["a"]], idx[m["b"]])))
    bo = {frozenset((idx[m["a"]], idx[m["b"]])): m["best_of"] for m in event["completed_matches"]}
    s = SwissState()
    while not s.is_finished():
        rnd = s.rounds_played + 1
        pairs = s.next_pairings()
        assert {frozenset(p) for p in pairs} == by_round[rnd], f"round {rnd} pairings differ"
        for a, b in pairs:
            key = frozenset((a, b))
            assert bo[key] == (3 if is_best_of_three(s.wins[a], s.losses[a]) else 1), f"format of {key}"
            w = winner_of[key]
            s.record_result(w, b if w == a else a)
        s.rounds_played += 1
    return teams, s


def test_stage1_results_follow_the_rules():
    event = json.loads(STAGE1.read_text(encoding="utf-8"))
    teams, s = replay(event)
    records = {}
    for i, t in enumerate(teams):
        records.setdefault(LABEL[RECORD_CODE[(s.wins[i], s.losses[i])]], set()).add(t["name"])
    assert records == {k: set(v) for k, v in event["final_records"].items()}


def test_stage2_seeds_9_to_16_follow_stage1_final_seeding():
    stage1 = json.loads(STAGE1.read_text(encoding="utf-8"))
    teams, s = replay(stage1)
    advanced = [i for i in range(16) if s.wins[i] == 3]
    # Rulebook "Mid-stage Seed Calculation": record, then Difficulty Score, then initial seed.
    order = sorted(advanced, key=lambda i: (-(s.wins[i] - s.losses[i]), -s.buchholz(i), i))
    stage2 = json.loads(STAGE2.read_text(encoding="utf-8"))
    by_seed = {t["seed"]: t for t in stage2["teams"]}
    assert [by_seed[9 + k]["name"] for k in range(8)] == [teams[i]["name"] for i in order]
    # Teams carry their Stage 1 lineup into Stage 2.
    for k, i in enumerate(order):
        assert by_seed[9 + k]["roster"] == teams[i]["roster"]
