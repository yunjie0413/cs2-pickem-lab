// Runs the simulations and ballot searches off the page's main thread.
// Message in:  { methods: [{ id, label, p1, p3 }], settings }
// Messages out: { type: 'progress', text, frac } ... then { type: 'result', per, cross, crossN } or { type: 'error' }.
import {
  N, runSims, Grader, bestExpected, bestThreshold, gradeBallot, adaptiveGrade, ballotKey,
} from './engine.js';

const SHORTLIST = 30;   // best ballots from the search that are graded on fresh simulations
const BATCH = 100000;   // fresh simulations added per step
const MIN_SIMS = 200000;
const CROSS_KEEP = 1000000; // fresh simulations kept per method to grade the other methods' ballots

self.onmessage = (event) => {
  const { methods, settings } = event.data;
  try {
    const fixed = new Map(settings.fixed.map(([a, b, w]) => [a < b ? a * N + b : b * N + a, w]));
    const rules = { threshold: settings.threshold, advanceIncludesPerfect: settings.advanceIncludesPerfect };
    const per = {};
    const kept = {};
    methods.forEach((m, mi) => {
      const step = (text, frac) => self.postMessage({
        type: 'progress', text: `${m.label}: ${text}`, frac: (mi + frac) / methods.length,
      });
      step('simulating stages to search ballots', 0);
      const search = runSims(m.p1, m.p3, settings.searchSims, settings.seed, fixed, settings.allBo3,
        (f) => step('simulating stages to search ballots', 0.25 * f));
      const g = new Grader(search, settings.searchSims, rules);
      step('searching about 40,000 ballots', 0.25);
      const expectedBallot = bestExpected(g);
      const shortlist = bestThreshold(g, { top: SHORTLIST, onProgress: (f) => step('searching about 40,000 ballots', 0.25 + 0.2 * f) });
      const ballots = shortlist.map((s) => s.ballot);
      if (!ballots.some((b) => ballotKey(b) === ballotKey(expectedBallot))) ballots.push(expectedBallot);
      let batchNo = 0;
      const res = adaptiveGrade(ballots,
        (size) => runSims(m.p1, m.p3, size, (settings.seed + 1000003 * ++batchNo) >>> 0, fixed, settings.allBo3), {
          batch: BATCH, tol: settings.tol, minSims: MIN_SIMS, maxSims: settings.maxSims, rules, keep: CROSS_KEEP,
          onBatch: (st) => step(`grading ${ballots.length} shortlisted ballots on fresh stages: ${st.n.toLocaleString()} so far, `
            + `best ${(100 * st.p).toFixed(1)}% ± ${(100 * st.margin).toFixed(2)} points${st.converged ? ', settled' : ''}`,
          0.45 + 0.53 * Math.min(1, st.n / settings.maxSims)),
        });
      kept[m.id] = { codes: res.kept, n: res.keptN };
      const iE = ballots.findIndex((b) => ballotKey(b) === ballotKey(expectedBallot));
      const entry = (i) => ({ ballot: ballots[i], p: res.p[i], expected: res.expected[i], dist: res.dist[i] });
      per[m.id] = {
        probs: res.probs,
        bestP: entry(res.leader),
        bestE: entry(iE),
        convergence: {
          n: res.n, converged: res.converged, margin: res.margin, maxEdge: res.maxEdge,
          rival: res.rival >= 0 ? entry(res.rival) : null, searchN: settings.searchSims, shortlist: ballots.length,
        },
      };
    });
    // Every method's two ballots, graded under every method's (kept) fresh simulations.
    const crossN = Math.min(...methods.map((m) => kept[m.id].n));
    const cross = [];
    for (const m of methods) {
      for (const [objective, e] of [['p5', per[m.id].bestP], ['expected', per[m.id].bestE]]) {
        const under = {};
        for (const other of methods) {
          const r = gradeBallot(kept[other.id].codes, crossN, e.ballot, rules);
          under[other.id] = { p: r.p, expected: r.expected };
        }
        cross.push({ method: m.id, objective, ballot: e.ballot, key: ballotKey(e.ballot), under });
      }
    }
    self.postMessage({ type: 'result', per, cross, crossN });
  } catch (err) {
    self.postMessage({ type: 'error', message: String((err && err.stack) || err) });
  }
};
