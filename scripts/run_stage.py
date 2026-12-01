"""Simulate a Swiss stage and compare the two ways of choosing a ballot.

Usage:
    python scripts/run_stage.py data/events/singapore-2026-stage1.json              (Model v1)
    python scripts/run_stage.py EVENT.json --model baseline --scale 1100            (Baseline 0)

Model v1 needs data/processed/model_v1.json (scripts/fit_model_v1.py, or
scripts/fit_final_only.py for the settled factor set) and uses
data/processed/bo_scales.json (scripts/check_bo_format.py) if present.
An event file's "previous_stages" (e.g. Stage 1 for Stage 2) adds those
stages' results to the ratings. More simulations: --sims / --confirm-sims.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pickem import simulate  # noqa: E402
from pickem.simulate import format_table  # noqa: E402
from pickem.ballot import Grader, adaptive_grade, best_expected, best_threshold  # noqa: E402
from pickem.baseline import matrices_from_points  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("event", type=Path)
    ap.add_argument("--sims", type=int, default=500_000, help="simulations used to search for ballots")
    ap.add_argument("--shortlist", type=int, default=30, help="best ballots from the search to grade on fresh simulations")
    ap.add_argument("--tol", type=float, default=0.0005,
                    help="stop when the best ballot's chance is known to +/- this (95%%) and no other shortlisted "
                         "ballot can be more than this much better (default 0.0005 = 0.05 percentage points)")
    ap.add_argument("--batch", type=int, default=100_000, help="fresh simulations added per step")
    ap.add_argument("--min-sims", type=int, default=200_000, help="fresh simulations at least")
    ap.add_argument("--max-sims", type=int, default=10_000_000, help="fresh simulations at most, converged or not")
    ap.add_argument("--confirm-sims", type=int, default=None,
                    help="grade on exactly this many fresh simulations instead (no convergence check)")
    ap.add_argument("--model", choices=["v1", "baseline"], default="v1")
    ap.add_argument("--scale", type=float, default=1100.0, help="Baseline 0 only: Elo scale (1100 = fitted in Step 5)")
    ap.add_argument("--seed", type=int, default=2026)
    ap.add_argument("--sigma", type=float, default=None,
                    help="Model v1 only: spread of each team's strength per simulated stage (blend-logit units; "
                         "default: data/processed/uncertainty.json, 0 if absent)")
    ap.add_argument("--no-recent", action="store_true",
                    help="Model v1 only: ignore HLTV results newer than Valve's match list (Step 9b)")
    args = ap.parse_args()

    event = json.loads(args.event.read_text(encoding="utf-8"))
    teams_info = sorted(event["teams"], key=lambda t: t["seed"])
    teams = [t["name"] for t in teams_info]
    sampler = None
    if args.model == "baseline":
        p_bo1, p_bo3 = matrices_from_points([t["vrs_points"] for t in teams_info], scale=args.scale)
        model_label = f"Baseline 0 (VRS points, Elo scale {args.scale:g})"
    else:
        from pickem.predict import event_matrices, load_model, stage_inputs
        # Results of earlier stages of this event (e.g. Stage 1 for Stage 2) feed the ratings.
        prev = [json.loads((ROOT / p).read_text(encoding="utf-8")) for p in event.get("previous_stages", [])]
        extra = [m for e in prev for m in stage_inputs(e)]
        recent_for = {t["name"]: t for e in prev for t in e["teams"]}
        recent_for.update({t["name"]: t for t in teams_info})
        eng, cfg = load_model(ROOT, recent_for=None if args.no_recent else list(recent_for.values()), extra=extra)
        bo_path = ROOT / "data/processed/bo_scales.json"
        bo = json.loads(bo_path.read_text(encoding="utf-8")) if bo_path.exists() else {"bo3_scale": 1.0}
        on = date.fromisoformat(event.get("start_date", date.today().isoformat()))
        p_bo1, p_bo3, states = event_matrices(eng, cfg, teams_info, on, bo3_scale=bo["bo3_scale"])
        missing = [t["name"] for t, s in zip(teams_info, states) if not s["found"]]
        kept = ", ".join(cfg.get("kept_factors", [])) or "none"
        sigma = args.sigma
        u_path = ROOT / "data/processed/uncertainty.json"
        if sigma is None:
            sigma = json.loads(u_path.read_text(encoding="utf-8"))["sigma"] if u_path.exists() else 0.0
        model_label = (f"Model v1 (own rating, factors kept: {kept}; VRS blend; BO3 scale {bo['bo3_scale']:.2f}"
                       f"{'' if bo_path.exists() else ' (NOT fitted: no HLTV data)'}; "
                       f"BO1 from BO3 by independent maps; strength spread per stage sigma = {sigma:g})")
        if sigma > 0:
            from pickem.predict import event_logits
            from pickem.uncertainty import make_sampler, marginal_check
            logit, _ = event_logits(eng, cfg, teams_info, on)
            sampler = make_sampler(logit, bo["bo3_scale"], sigma)
            d1, d3 = marginal_check(logit, bo["bo3_scale"], sigma)
            model_label += (f"\n  single-match probabilities averaged over the strength draws differ from the "
                            f"fixed ones by at most {d1:.3f} (BO1) / {d3:.3f} (BO3)")
        rec = cfg.get("recent")
        if rec is not None:
            model_label += (f"\n  HLTV results newer than Valve's match list: {len(rec.inputs)} matches used, "
                            f"{len(rec.skipped)} skipped")
            for line in rec.skipped:
                model_label += f"\n    skipped: {line}"
        if cfg.get("extra"):
            model_label += (f"\n  results of earlier stages of this event: {cfg['extra']} matches "
                            f"({', '.join(e['stage'] for e in prev)})")
        if missing:
            model_label += f"\n  WARNING: no match history found for {', '.join(missing)}"
        model_label += "\n  team ratings (matched in Valve's data as / matches played / last match):"
        for t, s in zip(teams_info, states):
            if s["found"]:
                model_label += (f"\n    {t['name']:<20} {s['rating']:7.0f}  as {s['matched_as']!r}, "
                                f"{s['played']} matches, last {s['last_match']}")
                if s.get("joined") or s.get("left"):
                    model_label += (f"\n    {'':<20} lineup differs from its last match: in "
                                    f"{', '.join(s['joined']) or '-'}, out {', '.join(s['left']) or '-'} "
                                    f"({s['roster_adj']:+.0f} rating from player ratings)")
    name_to_idx = {n: i for i, n in enumerate(teams)}
    fixed = {}
    for m in event.get("completed_matches", []):
        a, b, w = name_to_idx[m["a"]], name_to_idx[m["b"]], name_to_idx[m["winner"]]
        fixed[(min(a, b), max(a, b))] = w

    print(f"{event['event']} - {event['stage']}  [{event.get('status', '')}]")
    if event.get("format") == "all_bo3":
        print("Format: every match is BO3")
    print(f"Model: {model_label}\n")

    t0 = time.time()
    all_bo3 = event.get("format") == "all_bo3"
    search = simulate.run(teams, p_bo1, p_bo3, n_sims=args.sims, seed=args.seed, fixed=fixed, sampler=sampler,
                          all_bo3=all_bo3)
    g_search = Grader(search.codes)
    be = best_expected(g_search)
    shortlist = best_threshold(g_search, top=args.shortlist)
    ballots = [b for b, _ in shortlist]
    if be not in ballots:
        ballots.append(be)
    print(f"Search: {args.sims:,} simulated stages, about 40,000 candidate ballots; shortlisted the best "
          f"{len(shortlist)} (search scores {shortlist[0][1]:.1%} down to {shortlist[-1][1]:.1%})"
          f"{' plus the most-expected-correct ballot' if len(ballots) > len(shortlist) else ''}. "
          f"({time.time() - t0:.0f}s)\n")

    if args.confirm_sims:
        min_sims = max_sims = args.confirm_sims
        batch = args.confirm_sims
    else:
        min_sims, max_sims, batch = args.min_sims, args.max_sims, args.batch
    seeds = iter(range(args.seed + 1, args.seed + 1_000_000))

    def next_batch(size):
        return simulate.run(teams, p_bo1, p_bo3, n_sims=size, seed=next(seeds), fixed=fixed, sampler=sampler,
                            all_bo3=all_bo3).codes

    print(f"Grading the shortlist on fresh simulations, {batch:,} at a time, until the best ballot's chance is known "
          f"to +/-{100 * args.tol:g} points and no other is more than {100 * args.tol:g} points better "
          f"(95% confidence; at most {max_sims:,}):")
    print(f"  {'simulations':>12} {'best ballot':>12} {'chance':>8} {'+/-':>6} {'others: at most':>16}")

    def show_step(st):
        edge = "-" if st["max_edge"] == float("-inf") else f"{100 * st['max_edge']:+.2f} pts"
        print(f"  {st['n']:>12,} {'#' + str(st['leader'] + 1):>12} {st['p']:>8.2%} {100 * st['margin']:>5.2f} "
              f"{edge:>16}{'  -> done' if st['converged'] else ''}", flush=True)

    res = adaptive_grade(ballots, next_batch, batch=batch, tol=args.tol, min_sims=min_sims, max_sims=max_sims,
                         on_batch=show_step)
    if res.converged:
        print(f"Settled after {res.n:,} fresh simulated stages.")
    else:
        print(f"Stopped at {res.n:,} fresh simulated stages without settling: ballot #{res.rival + 1} could still be "
              f"up to {100 * res.max_edge:.2f} points better than #{res.leader + 1}; treat them as a tie.")
    print(f"(total time {time.time() - t0:.0f}s)\n")
    print(format_table(teams, res.record_probs, res.n))

    def show(label, i):
        b = res.ballots[i]
        print(f"\n{label}")
        print("  " + b.describe(teams))
        print(f"  expected correct = {res.expected[i]:.2f}   P(>= 5) = {res.p[i]:.1%}")
        print("  P(exactly k correct): " + "  ".join(f"{k}:{p:.0%}" for k, p in enumerate(res.dist[i]) if p >= 0.005))

    ia = res.ballots.index(be)
    print("\nAll numbers below are graded on the fresh simulations (not the ones used to search).")
    show("A) Maximise expected correct picks", ia)
    show(f"B) Maximise P(>= 5 correct)  [+/-{100 * res.margin:.2f} points]", res.leader)
    if ia == res.leader:
        print("\nBoth objectives chose the same ballot for this stage.")

if __name__ == "__main__":
    main()
