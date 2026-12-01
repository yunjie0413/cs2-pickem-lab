# The current strategy, on one page

Last updated 2026-12-01 (before Singapore Stage 3). Details and evidence are in
[JOURNAL.md](JOURNAL.md); reasons in [decisions/](decisions/).

## Goal
For each Swiss stage of a Major, choose the Pick'Em ballot (2 picks for 3-0, 6
for "advances with 3-1 or 3-2", 2 for 0-3) with the **highest chance of 5 or
more correct picks**. Five is what the Pick'Em rewards; more earns nothing
extra ([decision 0002](decisions/0002-objective-p-at-least-5.md)).

## 1. Predict every possible match
- **Model v1**: our own Elo-style rating, replayed over every match in Valve's
  published match history (VRS snapshots), plus the HLTV results Valve's list
  doesn't have yet (when collected on the PC), plus the earlier stages of the
  same Major. New teams learn 16x faster at first; one match moves an
  established team by at most 32 points.
- Blended with Valve's VRS points (weights 0.581 own / 0.093 VRS), fitted on
  past matches.
- **BO3** probabilities calibrated on real LAN BO3s (scale 1.11). **BO1** comes
  from the BO3 probability by independent maps: a 60% BO3 favourite is about a
  56-57% BO1 favourite.
- **No extra factors.** Region strength, faster learning after breaks, roster
  resets, LAN weighting, per-team curves, player ratings, map pools and extra
  strength spread were all tested on held-out matches; none passed the 2
  standard-error bar ([0005](decisions/0005-model-v1-factors.md),
  [0007](decisions/0007-backward-elimination.md)).
- Evidence: on 1,440 matches it never saw, Model v1 beats Valve's points by
  0.011 log loss per match (3.2 standard errors). Real but modest.

## 2. Simulate the whole stage
- Valve's Swiss rules exactly: round 1 seed i v i+8, Buchholz tiebreaks, no
  rematches, the round 4-5 priority table; BO1 except deciders, or **every
  match BO3** when a stage uses that (Singapore Stage 3).
- Results already played are fixed; the rest is simulated. 100,000 stages is
  enough (±0.3 points); 1,000,000 narrows the random error to ±0.1 but doesn't
  make the model more accurate.

## 3. Choose the ballot
- Grade candidate ballots on whole simulated stages, so picks that succeed
  together are counted correctly (a 3-0 pick and a 0-3 pick that meet in round
  1 help each other).
- Search about 40,000 candidates, re-grade the best 20 on fresh simulations
  (the best of many noisy scores overstates itself).
- Compare with the ballot that maximises expected correct picks. If the two
  are within noise, either is fine; prefer fewer picks that can block each
  other (Step 10: FlyQuest v Imperial for 0-3).

## 4. Keep the data current before each stage
1. Record the finished stage's results in its event file; the replay test
   (`tests/test_event_results.py`) must pass. It checks every pairing against
   the rules and the next stage's seeds 9-16.
2. Build the next stage's event file: invited teams are seeds 1-8 by VRS;
   qualifiers 9-16 by their final seed in the stage before.
3. Run `python scripts/run_stage.py <event file> --sims 1000000 --confirm-sims 1000000`,
   or open the website and compare methods.

## What to expect
Stage 1 and 2 ballots have about a 20-25% chance of 5+ correct; Stage 3 (all
BO3, big gaps between invited teams and qualifiers) about 35%. Most stages are
still more likely to fail than pass. So far: Stage 1 got 3 of 10, Stage 2 got
6 of 10 (passed).

## Known weak spots
- Recent form: Valve's list ends at its last monthly snapshot; HLTV results fill
  the gap only where collected (on the PC).
- Rosters of invited teams aren't checked automatically.
- Region strength is unresolved: it helped on cross-region matches in every
  test but never cleared the bar.
