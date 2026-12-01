# The current strategy, on one page

Last updated 2026-12-01 (before Singapore Stage 3). Evidence: [JOURNAL.md](JOURNAL.md);
reasons: [decisions/](decisions/).

## Goal
For each Swiss stage, choose the Pick'Em ballot (2 teams to finish 3-0, 6 to
advance with 3-1 or 3-2, 2 to finish 0-3) that has the **highest chance of
getting at least 5 of the 10 picks right**, because 5 is what the Pick'Em
rewards. This is not always the ballot with the most correct picks on average
([decision 0002](decisions/0002-objective-p-at-least-5.md)).

## Step 1: a chance for every possible match
Every team gets a **rating**: a number such as 2,100. It comes from replaying
about 26,700 past matches in date order (Valve's published results since
February 2024, plus this Major's earlier stages). After each match the winner
takes rating points from the loser: up to 32 for an established team, more for
an upset, and up to 16 times as many for a team with few matches, so new teams
find their level quickly.

**Best-of-three chance.** The rating gap between two teams becomes a chance by a
fixed curve (plus a small contribution from the gap in Valve's VRS points).
With equal VRS points:

| Rating gap | Wins a BO3 | Wins a BO1 |
|---|---|---|
| 0 | 50% | 50% |
| 100 | 59% | 56% |
| 200 | 68% | 62% |
| 300 | 75% | 68% |

How steep that curve is was **fitted on 2,023 real LAN best-of-three matches
between top-50 teams**: the steepness under which those matches' actual
winners were most likely (Step 6b). On 1,440 later matches the model had never
seen, favourites it gave 55-70% won within about 2 points of that (Step 9).

**Best-of-one chance.** There were only 300 real LAN best-of-ones, too few to fit
their own curve. So a BO1 chance is worked out from the BO3 chance: if a team
wins each map with chance p, it wins a best-of-three with chance
p × p × (3 − 2p). The BO1 chance is the p that gives the BO3 chance in the
table, e.g. 59% → 56%. On the 300 real BO1s this predicted as well as fitting
them directly (log loss 0.6684 v 0.6681). The effect: upsets are more likely
in BO1s, which are 20 of the 33 matches in Stages 1-2; Stage 3 has none.

**Nothing else is added.** Region strength, faster learning after breaks,
lineup-change resets, LAN weighting, per-team curves, player ratings, map pools
and extra randomness per team were each tested on matches the model hadn't
seen; none improved predictions clearly enough (by 2 standard errors) to keep.

**How good is it?** On those 1,440 unseen matches between top-50 teams the
favourite won 60.8% of the time. Model v1's log loss was 0.6538, Valve's VRS
points 0.6648, a coin flip 0.6931 (lower is better): better than VRS by 0.011
per match, 3.2 standard errors.

## Step 2: play the stage many times
A simulated stage plays all 33 matches by Valve's rules: round 1 is seed 1 v 9,
2 v 10 … 8 v 16; later rounds pair teams with the same record, highest seed
against lowest, using Buchholz (the summed wins minus losses of each team's
past opponents) and avoiding rematches. Matches already played keep their real
result.

## Step 3: find the ballot
1. **Search.** On 200,000 simulated stages, score about 40,000 candidate ballots
   (the 6 likeliest teams for 3-0, the 6 likeliest for 0-3, the 10 likeliest to
   advance) by the share of stages in which they get 5+ right. Keep the best 30.
2. **Grade until settled** ([decision 0009](decisions/0009-simulate-until-settled.md)).
   Grade those 30 on fresh simulated stages, 100,000 at a time. After each batch,
   compute (a) how precisely the leader's chance is known, e.g. 35.1% ± 0.17
   points (95% confidence), and (b) how much better any other ballot could
   still be. Stop when both are within **0.05 points**, or at 10,000,000 stages
   (about 3.5-5 million are needed; a few minutes). At this precision, repeated
   runs and the website give the same ballot unless two ballots are within
   0.05 points of each other, a true tie.
3. Also report the ballot with the most correct picks on average. Picks that
   tend to come true together help when fewer than 5 correct are expected: in
   Stage 3, Spirit (3-0) plays Astralis (0-3) in round 1, so Spirit goes 3-0 in
   33% of the stages where Astralis goes 0-3, against 24% overall.

## Step 4: before every stage
1. Record the finished stage's results; `tests/test_event_results.py` replays
   them and checks every pairing and the next stage's seeds 9-16.
2. Build the next stage: invited teams are seeds 1-8 in VRS order; qualifiers
   9-16 in their final order from the stage before.
3. Run `python scripts/run_stage.py data/events/<stage>.json`, or use the website.

## What to expect
Stages 1-2: about a 20-25% chance of 5+ correct. Stage 3 (all BO3; invited teams
rated well above the qualifiers): about 35%. So far: Stage 1 got 3 of 10, Stage 2
got 6 of 10 (passed).

## Known weak spots
- Recent form: Valve's list ends at its last monthly snapshot (1 November for
  this Major); newer results come in only where collected.
- Invited teams' lineups aren't checked automatically.
- Region strength: it helped on matches between regions in every test but
  never clearly enough to keep.
