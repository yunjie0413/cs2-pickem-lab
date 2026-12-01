// Runs the simulations and ballot searches off the page's main thread.
// Message in:  { methods: [{ id, label, p1, p3 }], settings }
// Messages out: { type: 'progress', text, frac } ... then { type: 'result', per, cross } or { type: 'error' }.
import {
  N, runSims, Grader, bestExpected, bestThreshold, gradeBallot, recordProbabilities, ballotKey,
} from './engine.js';

self.onmessage = (event) => {
  const { methods, settings } = event.data;
  try {
    const fixed = new Map(settings.fixed.map(([a, b, w]) => [a < b ? a * N + b : b * N + a, w]));
    const rules = { threshold: settings.threshold, advanceIncludesPerfect: settings.advanceIncludesPerfect };
    const per = {};
    const fresh = {};
    const t0 = Date.now();
    methods.forEach((m, mi) => {
      const step = (text, frac) => self.postMessage({
        type: 'progress', text: `${m.label}: ${text}`, frac: (mi + frac) / methods.length,
      });
      step('simulating stages to search ballots', 0);
      const search = runSims(m.p1, m.p3, settings.searchSims, settings.seed, fixed, settings.allBo3,
        (f) => step('simulating stages to search ballots', 0.3 * f));
      const g = new Grader(search, settings.searchSims, rules);
      step('searching ballots', 0.3);
      const expectedBallot = bestExpected(g);
      const finalists = bestThreshold(g, { onProgress: (f) => step('searching ballots', 0.3 + 0.3 * f) });
      // Fresh, independent simulations grade the finalists (the best of many noisy scores overstates itself).
      const codes = runSims(m.p1, m.p3, settings.confirmSims, settings.seed + 1000003, fixed, settings.allBo3,
        (f) => step('simulating fresh stages to grade them', 0.6 + 0.38 * f));
      fresh[m.id] = codes;
      const graded = finalists
        .map(({ ballot }) => ({ ballot, ...gradeBallot(codes, settings.confirmSims, ballot, rules) }))
        .sort((x, y) => y.p - x.p);
      per[m.id] = {
        probs: recordProbabilities(codes, settings.confirmSims).map((r) => Array.from(r)),
        bestP: graded[0],
        bestE: { ballot: expectedBallot, ...gradeBallot(codes, settings.confirmSims, expectedBallot, rules) },
        runnersUp: graded.slice(1, 5),
      };
    });
    // Every method's two ballots, graded under every method's simulations.
    const cross = [];
    for (const m of methods) {
      for (const [objective, entry] of [['p5', per[m.id].bestP], ['expected', per[m.id].bestE]]) {
        const under = {};
        for (const other of methods) {
          const r = gradeBallot(fresh[other.id], settings.confirmSims, entry.ballot, rules);
          under[other.id] = { p: r.p, expected: r.expected };
        }
        cross.push({ method: m.id, objective, ballot: entry.ballot, key: ballotKey(entry.ballot), under });
      }
    }
    self.postMessage({ type: 'result', per, cross, seconds: (Date.now() - t0) / 1000 });
  } catch (err) {
    self.postMessage({ type: 'error', message: String((err && err.stack) || err) });
  }
};
