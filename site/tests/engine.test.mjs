// Tests for site/js/engine.js (run: node --test site/tests/). The engine is a port of
// the Python package; these tests hold it to the same rules and to the Python numbers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  N, SwissState, simulateStage, mulberry32, runSims, Grader, bestThreshold, bestExpected, gradeBallot,
  combinations, makeBallot, popcount32, modelMatrices, toFlat, isBestOfThree, LABEL, recordCode, adaptiveGrade,
} from '../js/engine.js';

const data = (name) => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), 'utf8'));
const coin = () => new Float64Array(N * N).fill(0.5);

for (const stage of ['singapore-2026-stage1', 'singapore-2026-stage2']) {
  test(`${stage}: recorded results replay under the rules`, () => {
    const d = data(stage);
    const idx = Object.fromEntries(d.teams.map((t) => [t.name, t.seed - 1]));
    const winner = new Map(), rounds = new Map();
    for (const m of d.completed_matches) {
      const key = [idx[m.a], idx[m.b]].sort((x, y) => x - y).join('-');
      winner.set(key, idx[m.winner]);
      if (!rounds.has(m.round)) rounds.set(m.round, new Set());
      rounds.get(m.round).add(key);
    }
    const s = new SwissState();
    while (!s.finished()) {
      const pairs = s.nextPairings().map(([a, b]) => [a, b].sort((x, y) => x - y).join('-'));
      assert.deepEqual(new Set(pairs), rounds.get(s.round + 1), `round ${s.round + 1}`);
      for (const key of pairs) {
        const [a, b] = key.split('-').map(Number);
        const w = winner.get(key);
        s.record(w, w === a ? b : a);
      }
      s.round++;
    }
    const finals = {};
    for (let t = 0; t < N; t++) {
      const lab = LABEL[recordCode(s.wins[t], s.losses[t])];
      (finals[lab] ||= new Set()).add(d.teams[t].name);
    }
    for (const [lab, names] of Object.entries(d.final_records)) assert.deepEqual(finals[lab], new Set(names));
  });
}

test('every stage has two 3-0, three 3-1, three 3-2, three 2-3, three 1-3, two 0-3; 33 matches', () => {
  const rand = mulberry32(1);
  for (let i = 0; i < 300; i++) {
    const log = [];
    const codes = simulateStage(coin(), coin(), rand, null, false, log);
    const count = {};
    for (const c of codes) count[c] = (count[c] || 0) + 1;
    assert.deepEqual(count, { 3: 2, 2: 3, 1: 3, '-1': 3, '-2': 3, '-3': 2 });
    assert.equal(log.length, 33);
    assert.equal(log.filter((m) => m[3] === 1).length, 20);
    assert.equal(new Set(log.map(([, a, b]) => [a, b].sort().join('-'))).size, 33);
  }
  const log = [];
  simulateStage(coin(), coin(), rand, null, true, log);
  assert.ok(log.every((m) => m[3] === 3));
});

test('higher seed always wins: round 2 is 1v8 2v7 3v6 4v5, seeds 1-2 go 3-0', () => {
  const p = new Float64Array(N * N);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) p[i * N + j] = i < j ? 1 : 0;
  const log = [];
  const codes = simulateStage(p, p, mulberry32(0), null, false, log);
  assert.deepEqual(log.filter((m) => m[0] === 2).map(([, a, b]) => [a, b]),
    [[0, 7], [1, 6], [2, 5], [3, 4], [8, 15], [9, 14], [10, 13], [11, 12]]);
  assert.deepEqual([codes[0], codes[1], codes[14], codes[15]], [3, 3, -3, -3]);
  assert.ok(isBestOfThree(2, 0) && isBestOfThree(0, 2) && !isBestOfThree(1, 1));
});

test('popcount32', () => {
  const rand = mulberry32(9);
  for (let i = 0; i < 2000; i++) {
    const x = (rand() * 4294967296) >>> 0;
    let naive = 0;
    for (let b = 0; b < 32; b++) naive += (x >>> b) & 1;
    assert.equal(popcount32(x | 0), naive);
  }
});

test('bitset ballot search equals brute force over the same candidates', () => {
  const d = data('singapore-2026-stage3');
  const p1 = toFlat(d.methods.model_v1.p_bo1), p3 = toFlat(d.methods.model_v1.p_bo3);
  const n = 3000;
  const codes = runSims(p1, p3, n, 5, null, true);
  const g = new Grader(codes, n);
  const opts = { kP: 3, kW: 3, kA: 8, top: 5 };
  const fast = bestThreshold(g, opts);
  // brute force over the same candidate sets
  const { mp, ma, mw } = g.marginals();
  const byDesc = (arr) => [...Array(N).keys()].sort((x, y) => (arr[y] - arr[x]) || (x - y));
  const cP = byDesc(mp).slice(0, 3), cW = byDesc(mw).slice(0, 3), cA = byDesc(ma).slice(0, 8);
  let best = -1;
  for (const P of combinations(cP, 2)) for (const W of combinations(cW.filter((t) => !P.includes(t)), 2)) {
    for (const A of combinations(cA, 6)) {
      if (A.some((t) => P.includes(t) || W.includes(t))) continue;
      best = Math.max(best, gradeBallot(codes, n, makeBallot(P, A, W)).p);
    }
  }
  assert.ok(Math.abs(fast[0].p - best) < 1e-12, `${fast[0].p} vs ${best}`);
  for (const f of fast) assert.ok(Math.abs(f.p - gradeBallot(codes, n, f.ballot).p) < 1e-12);
  const e = bestExpected(g);
  assert.equal(new Set([...e.perfect, ...e.advance, ...e.winless]).size, 10);
});

test("Model v1 formula on the exported ratings reproduces the exported matrices", () => {
  for (const stage of ['singapore-2026-stage2', 'singapore-2026-stage3']) {
    const d = data(stage);
    const m = d.methods.model_v1;
    const { p1, p3 } = modelMatrices(d.teams.map((t) => t.rating), d.teams.map((t) => t.vrs_points), m.params,
      d.teams.map((t) => t.vol));
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      assert.ok(Math.abs(p3[i * N + j] - m.p_bo3[i][j]) < 2e-4, `${stage} BO3 ${i},${j}`);
      assert.ok(Math.abs(p1[i * N + j] - m.p_bo1[i][j]) < 2e-4, `${stage} BO1 ${i},${j}`);
    }
  }
});

test('adaptiveGrade: same numbers as grading all batches at once; stops when settled or at the cap', () => {
  const d = data('singapore-2026-stage3');
  const p1 = toFlat(d.methods.model_v1.p_bo1), p3 = toFlat(d.methods.model_v1.p_bo3);
  const g = new Grader(runSims(p1, p3, 4000, 3, null, true), 4000);
  const cands = bestThreshold(g, { kP: 4, kW: 4, kA: 8, top: 4 }).map((x) => x.ballot);
  const seen = [];
  let seed = 100;
  const next = (size) => { const c = runSims(p1, p3, size, seed++, null, true); seen.push(c); return c; };
  const res = adaptiveGrade(cands, next, { batch: 1000, tol: 0.5, minSims: 3000, maxSims: 3000, keep: 1500 });
  assert.equal(res.n, 3000);
  const all = new Int8Array(3000 * N);
  seen.forEach((c, i) => all.set(c, i * 1000 * N));
  cands.forEach((b, i) => {
    const r = gradeBallot(all, 3000, b);
    assert.ok(Math.abs(res.p[i] - r.p) < 1e-12 && Math.abs(res.expected[i] - r.expected) < 1e-12);
  });
  assert.equal(res.keptN, 1500);
  assert.deepEqual(Array.from(res.kept.subarray(0, 1500 * N)), Array.from(all.subarray(0, 1500 * N)));
  const loose = adaptiveGrade(cands, (size) => runSims(p1, p3, size, seed++, null, true),
    { batch: 2000, tol: 0.05, minSims: 2000, maxSims: 50000 });
  assert.ok(loose.converged && loose.n < 50000 && loose.margin <= 0.05 && loose.maxEdge <= 0.05);
  const strict = adaptiveGrade(cands, (size) => runSims(p1, p3, size, seed++, null, true),
    { batch: 2000, tol: 1e-6, minSims: 2000, maxSims: 6000 });
  assert.ok(!strict.converged);
  assert.deepEqual(strict.history.map((h) => h.n), [2000, 4000, 6000]);
});
