// Swiss stage rules, Monte Carlo simulation and Pick'Em ballot search.
// A JavaScript port of pickem/swiss.py, pickem/simulate.py and pickem/ballot.py,
// checked against them by site/tests/engine.test.mjs. Team = initial seed index
// (0 = seed 1). Result code = wins - losses: 3-0 -> 3, 3-1 -> 2, 3-2 -> 1,
// 2-3 -> -1, 1-3 -> -2, 0-3 -> -3.

export const N = 16;
export const RESULT_ORDER = [3, 2, 1, -1, -2, -3];
export const LABEL = { 3: '3-0', 2: '3-1', 1: '3-2', '-1': '2-3', '-2': '1-3', '-3': '0-3' };

// Rulebook priority table for rounds 4-5 (pools of 6): first row without a rematch.
export const PRIORITY_TABLE = [
  [[1, 6], [2, 5], [3, 4]], [[1, 6], [2, 4], [3, 5]], [[1, 5], [2, 6], [3, 4]], [[1, 5], [2, 4], [3, 6]],
  [[1, 4], [2, 6], [3, 5]], [[1, 4], [2, 5], [3, 6]], [[1, 6], [2, 3], [4, 5]], [[1, 5], [2, 3], [4, 6]],
  [[1, 3], [2, 6], [4, 5]], [[1, 3], [2, 5], [4, 6]], [[1, 4], [2, 3], [5, 6]], [[1, 3], [2, 4], [5, 6]],
  [[1, 2], [3, 6], [4, 5]], [[1, 2], [3, 5], [4, 6]], [[1, 2], [3, 4], [5, 6]],
];

export const isBestOfThree = (wins, losses) => wins === 2 || losses === 2;
const ROUND1 = Object.freeze([[0, 8], [1, 9], [2, 10], [3, 11], [4, 12], [5, 13], [6, 14], [7, 15]]); // seed 1 v 9 ...
export const recordCode = (w, l) => (w === 3 ? 3 - l : -(3 - w));

function pairHighVsLowFull(order, met) {
  // Rounds 2-3: highest seed v lowest seed that isn't a rematch; backtrack at a dead end.
  if (order.length === 0) return [];
  const top = order[0];
  const rest = order.slice(1);
  for (let i = rest.length - 1; i >= 0; i--) {
    const opp = rest[i];
    if (met(top, opp)) continue;
    const sub = pairHighVsLowFull(rest.filter((t) => t !== opp), met);
    if (sub) return [[top, opp], ...sub];
  }
  return null;
}

function pairHighVsLow(order, met) {
  // Fast path: the same greedy choices as the full search; only a dead end needs backtracking.
  const n = order.length, used = [false, false, false, false, false, false, false, false], out = [];
  for (let i = 0; i < n; i++) {
    if (used[i]) continue;
    used[i] = true;
    let j = n - 1;
    while (j > i && (used[j] || met(order[i], order[j]))) j--;
    if (j <= i) return pairHighVsLowFull(order, met);
    used[j] = true;
    out.push([order[i], order[j]]);
  }
  return out;
}

function pairByPriorityTable(order, met) {
  if (order.length !== 6) throw new Error(`priority table needs a pool of 6, got ${order.length}`);
  for (const row of PRIORITY_TABLE) {
    if (!met(order[row[0][0] - 1], order[row[0][1] - 1]) && !met(order[row[1][0] - 1], order[row[1][1] - 1])
        && !met(order[row[2][0] - 1], order[row[2][1] - 1])) {
      return row.map(([a, b]) => [order[a - 1], order[b - 1]]);
    }
  }
  return PRIORITY_TABLE[0].map(([a, b]) => [order[a - 1], order[b - 1]]);
}

export class SwissState {
  constructor() {
    this.wins = new Int8Array(N);
    this.losses = new Int8Array(N);
    this.oppList = new Int8Array(N * 5); // opponents faced, 5 slots per team
    this.oppN = new Uint8Array(N);
    this.round = 0; // rounds played
    this._met = (x, y) => this.met(x, y);
  }
  reset() { this.wins.fill(0); this.losses.fill(0); this.oppN.fill(0); this.round = 0; }
  active(t) { return this.wins[t] < 3 && this.losses[t] < 3; }
  finished() { for (let t = 0; t < N; t++) if (this.active(t)) return false; return true; }
  met(a, b) {
    const o = a * 5, n = this.oppN[a];
    for (let i = 0; i < n; i++) if (this.oppList[o + i] === b) return true;
    return false;
  }
  buchholz(t) {
    let s = 0;
    const o = t * 5, n = this.oppN[t];
    for (let i = 0; i < n; i++) { const x = this.oppList[o + i]; s += this.wins[x] - this.losses[x]; }
    return s;
  }
  record(winner, loser) {
    this.wins[winner]++; this.losses[loser]++;
    this.oppList[winner * 5 + this.oppN[winner]++] = loser;
    this.oppList[loser * 5 + this.oppN[loser]++] = winner;
  }
  // Active teams grouped by record (best record first); each pool sorted by mid-stage
  // seed: Difficulty Score (Buchholz, higher first), then initial seed.
  pools() {
    const bh = new Int16Array(N);
    for (let t = 0; t < N; t++) if (this.active(t)) bh[t] = this.buchholz(t);
    const out = [];
    for (let w = 2; w >= 0; w--) {
      for (let l = 0; l <= 2; l++) {
        const arr = [];
        for (let t = 0; t < N; t++) if (this.wins[t] === w && this.losses[t] === l) arr.push(t);
        if (arr.length) { arr.sort((x, y) => (bh[y] - bh[x]) || (x - y)); out.push(arr); }
      }
    }
    return out;
  }
  nextPairings() {
    const rnd = this.round + 1;
    if (rnd === 1) return ROUND1; // read-only: callers only iterate
    const met = this._met;
    const out = [];
    for (const order of this.pools()) {
      let p;
      if (rnd <= 3) {
        p = pairHighVsLow(order, met);
        if (!p) { p = []; for (let i = 0; i < order.length / 2; i++) p.push([order[i], order[order.length - 1 - i]]); }
      } else {
        p = pairByPriorityTable(order, met);
      }
      for (let i = 0; i < p.length; i++) out.push(p[i]);
    }
    return out;
  }
  codes() {
    const c = new Int8Array(N);
    for (let t = 0; t < N; t++) c[t] = recordCode(this.wins[t], this.losses[t]);
    return c;
  }
}

export const pairKey = (a, b) => (a < b ? a * N + b : b * N + a);

// One stage. p1/p3: Float64Array(256), P(row beats column) in a BO1 / BO3.
// fixed: Map pairKey -> winner (results already known). allBo3: every match a BO3.
function playStage(s, p1, p3, rand, fixed, allBo3, log, out, offset) {
  if (fixed && fixed.size === 0) fixed = null;
  for (let rnd = 1; rnd <= 5; rnd++) {
    for (const [a, b] of s.nextPairings()) {
      const bo3 = allBo3 || isBestOfThree(s.wins[a], s.losses[a]);
      let w;
      if (fixed !== null && fixed.has(pairKey(a, b))) w = fixed.get(pairKey(a, b));
      else w = rand() < (bo3 ? p3[a * N + b] : p1[a * N + b]) ? a : b;
      s.record(w, w === a ? b : a);
      if (log) log.push([rnd, a, b, bo3 ? 3 : 1, w]);
    }
    s.round++;
  }
  for (let t = 0; t < N; t++) out[offset + t] = recordCode(s.wins[t], s.losses[t]);
}

export function simulateStage(p1, p3, rand, fixed = null, allBo3 = false, log = null) {
  const out = new Int8Array(N);
  playStage(new SwissState(), p1, p3, rand, fixed, allBo3, log, out, 0);
  return out;
}

// Deterministic pseudo-random numbers in [0, 1): same seed, same simulations.
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// nSims stages -> Int8Array(nSims * 16) of result codes (row = one simulated stage).
export function runSims(p1, p3, nSims, seed, fixed = null, allBo3 = false, onProgress = null) {
  const rand = mulberry32(seed);
  const codes = new Int8Array(nSims * N);
  const state = new SwissState();
  for (let s = 0; s < nSims; s++) {
    state.reset();
    playStage(state, p1, p3, rand, fixed, allBo3, null, codes, s * N);
    if (onProgress && (s & 16383) === 0) onProgress(s / nSims);
  }
  return codes;
}

// (16 x 6) record probabilities in RESULT_ORDER columns.
export function recordProbabilities(codes, nSims) {
  const out = Array.from({ length: N }, () => new Float64Array(6));
  const col = { 3: 0, 2: 1, 1: 2, '-1': 3, '-2': 4, '-3': 5 };
  for (let s = 0; s < nSims; s++) for (let t = 0; t < N; t++) out[t][col[codes[s * N + t]]]++;
  for (const row of out) for (let k = 0; k < 6; k++) row[k] /= nSims;
  return out;
}

// ---------------------------------------------------------------- ballots
// Valve Major Pick'Em: 2 picks for 3-0, 6 for "advances with 3-1 or 3-2", 2 for 0-3; 5+ correct passes.
export const DEFAULT_RULES = { threshold: 5, advanceIncludesPerfect: false };

export function makeBallot(perfect, advance, winless) {
  const s = (a) => [...a].sort((x, y) => x - y);
  return { perfect: s(perfect), advance: s(advance), winless: s(winless) };
}
export const ballotKey = (b) => `${b.perfect.join(',')}|${b.advance.join(',')}|${b.winless.join(',')}`;

const isPerfect = (c) => c === 3;
const isWinless = (c) => c === -3;
const isAdvance = (c, rules) => c === 2 || c === 1 || (rules.advanceIncludesPerfect && c === 3);

// Correct picks per simulated stage, straight from the result codes.
export function ballotHits(codes, nSims, ballot, rules = DEFAULT_RULES) {
  const hits = new Uint8Array(nSims);
  for (let s = 0; s < nSims; s++) {
    const o = s * N;
    let h = 0;
    for (const t of ballot.perfect) h += isPerfect(codes[o + t]);
    for (const t of ballot.advance) h += isAdvance(codes[o + t], rules);
    for (const t of ballot.winless) h += isWinless(codes[o + t]);
    hits[s] = h;
  }
  return hits;
}

export function gradeBallot(codes, nSims, ballot, rules = DEFAULT_RULES) {
  const hits = ballotHits(codes, nSims, ballot, rules);
  const dist = new Float64Array(11);
  let sum = 0, pass = 0;
  for (let s = 0; s < nSims; s++) { dist[hits[s]]++; sum += hits[s]; if (hits[s] >= rules.threshold) pass++; }
  for (let k = 0; k <= 10; k++) dist[k] /= nSims;
  return { p: pass / nSims, expected: sum / nSims, dist: Array.from(dist) };
}

// Hit tables (team-major) for the ballot search.
export class Grader {
  constructor(codes, nSims, rules = DEFAULT_RULES) {
    this.n = nSims; this.rules = rules;
    this.hp = new Uint8Array(N * nSims); this.ha = new Uint8Array(N * nSims); this.hw = new Uint8Array(N * nSims);
    for (let s = 0; s < nSims; s++) {
      for (let t = 0; t < N; t++) {
        const c = codes[s * N + t];
        const i = t * nSims + s;
        this.hp[i] = isPerfect(c); this.ha[i] = isAdvance(c, rules); this.hw[i] = isWinless(c);
      }
    }
  }
  marginals() {
    const mp = new Float64Array(N), ma = new Float64Array(N), mw = new Float64Array(N);
    for (let t = 0; t < N; t++) {
      let a = 0, b = 0, c = 0;
      for (let s = 0, i = t * this.n; s < this.n; s++, i++) { a += this.hp[i]; b += this.ha[i]; c += this.hw[i]; }
      mp[t] = a / this.n; ma[t] = b / this.n; mw[t] = c / this.n;
    }
    return { mp, ma, mw };
  }
}

export function combinations(items, k) {
  const out = [];
  const rec = (start, acc) => {
    if (acc.length === k) { out.push(acc.slice()); return; }
    for (let i = start; i < items.length; i++) { acc.push(items[i]); rec(i + 1, acc); acc.pop(); }
  };
  rec(0, []);
  return out;
}

// Most expected correct picks (exact): expected correct = sum of each pick's own chance.
export function bestExpected(g) {
  const { mp, ma, mw } = g.marginals();
  const all = [...Array(N).keys()];
  let best = null, bestScore = -1;
  for (const P of combinations(all, 2)) {
    const rest = all.filter((t) => !P.includes(t));
    for (const W of combinations(rest, 2)) {
      const pool = rest.filter((t) => !W.includes(t)).sort((x, y) => (ma[y] - ma[x]) || (x - y));
      const A = pool.slice(0, 6);
      const score = mp[P[0]] + mp[P[1]] + mw[W[0]] + mw[W[1]] + A.reduce((s, t) => s + ma[t], 0);
      if (score > bestScore + 1e-12) { bestScore = score; best = makeBallot(P, A, W); }
    }
  }
  return best;
}

export function popcount32(x) {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  x = (x + (x >>> 4)) & 0x0f0f0f0f;
  return Math.imul(x, 0x01010101) >>> 24;
}

// Highest P(correct >= threshold). Each slot is limited to its most promising teams
// (top kP for 3-0, top kW for 0-3, top kA for advance) and every ballot built from them
// is graded on the same simulations, using bitsets: for each set of six advance picks,
// G[k] = stages where at least k of them are right; for each 3-0/0-3 choice, M[b] =
// stages where those four picks give b correct; P(>= T) = sum_b |M[b] & G[T - b]| / n.
export function bestThreshold(g, { kP = 6, kW = 6, kA = 10, top = 20, onProgress = null } = {}) {
  const { mp, ma, mw } = g.marginals();
  const n = g.n, W = Math.ceil(n / 32), T = g.rules.threshold;
  const byDesc = (arr) => [...Array(N).keys()].sort((x, y) => (arr[y] - arr[x]) || (x - y));
  const candP = byDesc(mp).slice(0, kP), candW = byDesc(mw).slice(0, kW), candA = byDesc(ma).slice(0, kA);
  const subsets = combinations(candA, 6);
  const G = new Uint32Array(subsets.length * 6 * W);
  const sum = new Uint8Array(n);
  subsets.forEach((sub, j) => {
    sum.fill(0);
    for (const t of sub) { const off = t * n; for (let s = 0; s < n; s++) sum[s] += g.ha[off + s]; }
    for (let s = 0; s < n; s++) {
      const v = sum[s];
      if (!v) continue;
      const word = s >>> 5, bit = 1 << (s & 31);
      for (let k = 1; k <= v; k++) G[(j * 6 + k - 1) * W + word] |= bit;
    }
  });
  const masks = new Uint32Array(5 * W);
  const base = new Uint8Array(n);
  const results = [];
  const pairsP = combinations(candP, 2);
  pairsP.forEach((P, ip) => {
    if (onProgress) onProgress(ip / pairsP.length);
    for (const Wn of combinations(candW.filter((t) => !P.includes(t)), 2)) {
      const used = new Set([...P, ...Wn]);
      const o0 = P[0] * n, o1 = P[1] * n, o2 = Wn[0] * n, o3 = Wn[1] * n;
      for (let s = 0; s < n; s++) base[s] = g.hp[o0 + s] + g.hp[o1 + s] + g.hw[o2 + s] + g.hw[o3 + s];
      masks.fill(0);
      const countB = new Float64Array(5);
      for (let s = 0; s < n; s++) { masks[base[s] * W + (s >>> 5)] |= 1 << (s & 31); countB[base[s]]++; }
      subsets.forEach((sub, j) => {
        if (sub.some((t) => used.has(t))) return;
        let c = 0;
        for (let b = 0; b <= 4; b++) {
          const k = T - b;
          if (k <= 0) { c += countB[b]; continue; }
          if (k > 6 || countB[b] === 0) continue;
          const gOff = (j * 6 + k - 1) * W, mOff = b * W;
          for (let w = 0; w < W; w++) { const x = masks[mOff + w] & G[gOff + w]; if (x !== 0) c += popcount32(x); }
        }
        results.push({ p: c / n, P, A: sub, W: Wn });
      });
    }
  });
  results.sort((x, y) => y.p - x.p);
  return results.slice(0, top).map((r) => ({ ballot: makeBallot(r.P, r.A, r.W), p: r.p }));
}

// ---------------------------------------------------------------- grading until settled
const COL = { 3: 0, 2: 1, 1: 2, '-1': 3, '-2': 4, '-3': 5 };

// Grade candidate ballots on fresh simulations, one batch at a time, until the answer is settled
// (the same rule as adaptive_grade in pickem/ballot.py). After each batch, with L the ballot with
// the highest chance p_L of reaching the threshold:
//   margin  = 1.96 * sqrt(p_L (1 - p_L) / n): the leader's chance is known to +/- margin (95%);
//   maxEdge = max over the other ballots k of (p_k - p_L) + 1.96 * SE(p_k - p_L), with the SE of
//             the paired difference on the same simulated stages: how much better than the
//             leader any other ballot could still be (95%).
// Stops when both are <= tol (after minSims), or at maxSims. nextBatch(size) returns fresh codes.
// keep: also return the first `keep` simulated stages (for grading other methods' ballots).
export function adaptiveGrade(ballots, nextBatch, {
  batch = 100000, tol = 0.0005, minSims = 200000, maxSims = 10000000, rules = DEFAULT_RULES, keep = 0, onBatch = null,
} = {}) {
  const K = ballots.length;
  const passes = new Float64Array(K), hitSum = new Float64Array(K), joint = new Float64Array(K * K);
  const dist = Array.from({ length: K }, () => new Float64Array(11));
  const counts = Array.from({ length: N }, () => new Float64Array(6));
  const x = new Uint8Array(K);
  const kept = keep > 0 ? new Int8Array(keep * N) : null;
  let keptN = 0, n = 0;
  const history = [];
  for (;;) {
    const codes = nextBatch(batch);
    const B = codes.length / N;
    if (kept && keptN < keep) {
      const take = Math.min(B, keep - keptN);
      kept.set(codes.subarray(0, take * N), keptN * N);
      keptN += take;
    }
    for (let s = 0; s < B; s++) {
      const o = s * N;
      for (let t = 0; t < N; t++) counts[t][COL[codes[o + t]]]++;
      for (let k = 0; k < K; k++) {
        const b = ballots[k];
        let h = 0;
        for (const t of b.perfect) if (codes[o + t] === 3) h++;
        for (const t of b.advance) if (isAdvance(codes[o + t], rules)) h++;
        for (const t of b.winless) if (codes[o + t] === -3) h++;
        hitSum[k] += h; dist[k][h]++;
        x[k] = h >= rules.threshold ? 1 : 0;
        passes[k] += x[k];
      }
      for (let i = 0; i < K; i++) if (x[i]) for (let j = i; j < K; j++) if (x[j]) joint[i * K + j]++;
    }
    n += B;
    let L = 0;
    for (let k = 1; k < K; k++) if (passes[k] > passes[L]) L = k;
    const pL = passes[L] / n;
    const margin = 1.96 * Math.sqrt(pL * (1 - pL) / n);
    let maxEdge = -Infinity, rival = -1;
    for (let k = 0; k < K; k++) {
      if (k === L) continue;
      const pk = passes[k] / n;
      const both = joint[Math.min(L, k) * K + Math.max(L, k)] / n;
      const v = Math.max(0, pL + pk - 2 * both - (pL - pk) ** 2);
      const e = (pk - pL) + 1.96 * Math.sqrt(v / n);
      if (e > maxEdge) { maxEdge = e; rival = k; }
    }
    const converged = n >= minSims && margin <= tol && maxEdge <= tol;
    const step = { n, leader: L, p: pL, margin, maxEdge, rival, converged };
    history.push(step);
    if (onBatch) onBatch(step);
    if (converged || n >= maxSims) {
      return {
        n, converged, leader: L, margin, maxEdge, rival, history,
        p: Array.from(passes, (c) => c / n), expected: Array.from(hitSum, (c) => c / n),
        dist: dist.map((d) => Array.from(d, (c) => c / n)), probs: counts.map((r) => Array.from(r, (c) => c / n)),
        kept, keptN,
      };
    }
  }
}

// ---------------------------------------------------------------- probabilities
export const sigmoid = (x) => 1 / (1 + Math.exp(-x));
export const bo3FromMap = (p) => p * p * (3 - 2 * p);
export function mapFromBo3(q) {
  let lo = 0, hi = 1;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (bo3FromMap(mid) < q) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}
export function toFlat(matrix) {
  const out = new Float64Array(N * N);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) out[i * N + j] = matrix[i][j];
  return out;
}
// Model v1's formula (pickem/predict.py): BO3 = sigmoid(scale x (w_own x c x rating gap + w_vrs x c x VRS gap)),
// c = ln(10) / 400; BO1 from BO3 by independent maps.
export function modelMatrices(ratings, vrsPoints, params, vols = null) {
  const p1 = new Float64Array(N * N).fill(0.5), p3 = new Float64Array(N * N).fill(0.5);
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      if (i === j) continue;
      const v = vols ? Math.exp(-(vols[i] + vols[j])) : 1;
      const z = params.ln10_400 * (ratings[i] - ratings[j]) * v;
      const x = params.ln10_400 * (vrsPoints[i] - vrsPoints[j]);
      const q = sigmoid(params.bo3_scale * (params.blend_own * z + params.blend_vrs * x));
      p3[i * N + j] = q; p1[i * N + j] = mapFromBo3(q);
    }
  }
  return { p1, p3 };
}
export function coinFlipMatrices() {
  return { p1: new Float64Array(N * N).fill(0.5), p3: new Float64Array(N * N).fill(0.5) };
}
