# 0009: Simulate until the answer is settled, not a fixed number of times

Date: 2026-12-01. Status: accepted (user's request: "increase iteration times but
stop if it converges").

## Before
A fixed 100,000 (later 1,000,000) simulated stages to search for ballots, and
the same number of fresh stages to grade the 20 best.

## Rule now (Python: `pickem/ballot.py: adaptive_grade`; website: `site/js/engine.js: adaptiveGrade`)
1. Search on 200,000 simulated stages; keep the best 30 ballots (plus the one
   with the most expected correct picks).
2. Grade them on fresh stages, 100,000 at a time. After each batch, with L the
   ballot with the highest share p_L of stages with 5+ correct:
   - **margin** = 1.96 × √(p_L (1 − p_L) / n): the leader's chance is known to
     ± margin with 95% confidence (35% at 300,000 stages: ± 0.17 points).
   - **max edge** = the largest, over the other ballots k, of
     (p_k − p_L) + 1.96 × SE(p_k − p_L), where SE comes from the stages on which
     the two ballots differ (they're graded on the same stages, so the
     comparison is much more precise than either estimate alone). It's how
     much better than the leader any other ballot could still be (95%).
3. Stop when both are at most 0.2 points (after at least 200,000 stages), or at
   5,000,000 (website: 3,000,000 by default). If it stops at the maximum, the
   ballots it couldn't separate are reported as a tie.

## Why these numbers
- 0.2 points of chance is 1 stage in 500: below anything a user could notice,
  and well below the model's own error.
- The shortlist of 30 is wide: on Stage 3 the 30th scored 3.1 points below the
  best in the search, whose own random error is about ± 0.2 points, so ballots
  outside it are not contenders.

## What "settled" does and doesn't mean
It means no shortlisted ballot is more than 0.2 points better. Two ballots within
0.2 points can come out in either order. On Stage 3 the website settled on 3-0
Vitality + FURIA and the Python run on Vitality + Spirit; graded on the same
2,000,000 stages, Vitality + Spirit is better by 0.16 ± 0.07 points. A tighter
setting (± 0.1) separates them, at about 1,000,000 stages.

## Effect
Stage 3 with Python: settled after 300,000 fresh stages, 69 s in total
(the fixed 1,000,000 + 1,000,000 run took 4 min 51 s). Same ballot, 35.1% ±
0.17. Website, three methods at default settings: 32 s.
