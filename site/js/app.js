// CS2 Pick'Em Lab - page logic. Data: data/manifest.json + one JSON per stage
// (scripts/export_site_data.py). Heavy work runs in js/worker.js.
import {
  N, SwissState, pairKey, isBestOfThree, recordCode, LABEL, toFlat, modelMatrices, coinFlipMatrices, sigmoid, mapFromBo3,
} from './engine.js';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct = (x, d = 1) => `${(100 * x).toFixed(d)}%`;
const store = {
  get(key, fallback) { try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode etc. */ } },
  del(key) { try { localStorage.removeItem(key); } catch { /* ignore */ } },
};

const METHODS = {
  model_v1: { label: 'Model v1', def: true },
  baseline: { label: 'VRS points', def: true },
  coinflip: { label: 'Coin flip', def: true,
    description: 'Every match 50/50. Not a prediction: it shows what the bracket alone gives, so the gap to it is what team knowledge adds.' },
  custom: { label: 'Custom', def: false,
    description: "Model v1's formula with the ratings you set below, e.g. for a stand-in or news the data can't show." },
};
const OBJ_LABEL = { p5: 'best chance of 5+', expected: 'most expected correct' };

let manifest = null;
let stage = null;
let worker = null;
let result = null;

async function fetchJSON(url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}

// ------------------------------------------------------------------ stage
const teamName = (i) => stage.teams[i].name;
const manualKey = () => `pickem:${stage.id}:manual`;
const customKey = () => `pickem:${stage.id}:custom`;

function fileResults() {
  const idx = Object.fromEntries(stage.teams.map((t, i) => [t.name, i]));
  return (stage.completed_matches || []).map((m) => ({ a: idx[m.a], b: idx[m.b], w: idx[m.winner], source: 'data' }));
}
function manualResults() { return store.get(manualKey(), []); }

// Replays the stage: pairings from Valve's rules, results where known. Returns rounds and the known results.
function replay() {
  const known = new Map();
  for (const r of fileResults()) known.set(pairKey(r.a, r.b), { w: r.w, source: 'data' });
  const manual = manualResults();
  const s = new SwissState();
  const rounds = [];
  const used = [];
  for (let rnd = 1; rnd <= 5; rnd++) {
    const pairs = s.nextPairings();
    const matches = pairs.map(([a, b]) => {
      const key = pairKey(a, b);
      let res = known.get(key);
      if (!res) {
        const m = manual.find((x) => x.round === rnd && pairKey(x.a, x.b) === key);
        if (m) res = { w: m.w, source: 'you' };
      }
      const bo3 = stage.format === 'all_bo3' || isBestOfThree(s.wins[a], s.losses[a]);
      return { a, b, bo: bo3 ? 3 : 1, res, rec: `${s.wins[a]}-${s.losses[a]}` };
    });
    rounds.push({ rnd, matches });
    // Known results of this round are fixed in the simulations, even if the round isn't complete.
    for (const m of matches) if (m.res) used.push([m.a, m.b, m.res.w]);
    if (matches.some((m) => !m.res)) break;
    for (const m of matches) s.record(m.res.w, m.res.w === m.a ? m.b : m.a);
    s.round++;
  }
  return { rounds, known: used, state: s, complete: s.finished() };
}

function renderStage() {
  $('#stage-title').textContent = `${stage.event} · ${stage.stage}`;
  $('#format-badge').textContent = stage.format === 'all_bo3' ? 'Every match BO3' : 'BO1, BO3 for advancement and elimination';
  const finished = stage.final_records ? 'Finished.' : 'Upcoming or in progress.';
  $('#stage-meta').textContent = `${stage.dates || stage.start_date} · ${finished} Data exported ${stage.generated_at}.`;
  const prevCols = ['stage1_record', 'stage2_record'].filter((k) => stage.teams.some((t) => t[k]));
  const head = `<tr><th class="num">Seed</th><th>Team</th><th>Found in Valve's data as</th><th class="num">VRS rank</th>
    <th class="num">VRS points</th><th class="num">Model v1 rating</th>${prevCols.map((k) => `<th>${k === 'stage1_record' ? 'Stage 1' : 'Stage 2'}</th>`).join('')}</tr>`;
  const rows = stage.teams.map((t) => `<tr><td class="num">${t.seed}</td><td>${esc(t.name)}${t.invited ? ' <span class="muted small">invited</span>' : ''}</td>
    <td class="muted">${t.found ? esc(t.matched_as) : '<b>not found</b>'}</td><td class="num">${t.vrs_global_rank ?? ''}</td>
    <td class="num">${t.vrs_points}</td><td class="num">${t.rating.toFixed(0)}</td>${prevCols.map((k) => `<td>${t[k] || ''}</td>`).join('')}</tr>`);
  $('#teams-table').innerHTML = `<thead>${head}</thead><tbody>${rows.join('')}</tbody>`;
  const notes = [stage.status, stage.format_note, ...(stage.data_notes || []), ...(stage.sources || [])].filter(Boolean);
  $('#data-notes').innerHTML = notes.map((n) => `<li>${esc(n)}</li>`).join('');
}

function renderRounds() {
  const { rounds, state, complete } = replay();
  const html = rounds.map(({ rnd, matches }) => {
    const rows = matches.map((m) => {
      const team = (i) => {
        if (m.res) return `<span class="team ${m.res.w === i ? 'win' : 'lose'}">${esc(teamName(i))}</span>`;
        return `<button class="pick" type="button" data-round="${rnd}" data-a="${m.a}" data-b="${m.b}" data-w="${i}" title="Mark as winner">${esc(teamName(i))}</button>`;
      };
      const src = m.res ? (m.res.source === 'you'
        ? `<button class="undo" type="button" data-undo-round="${rnd}" data-a="${m.a}" data-b="${m.b}" title="Remove this result">entered by you ✕</button>`
        : '') : '';
      return `<div class="match"><span class="bo">BO${m.bo}</span>${team(m.a)}<span class="muted">v</span>${team(m.b)}${src}</div>`;
    }).join('');
    return `<div class="round"><h3>Round ${rnd}</h3>${rows}</div>`;
  }).join('');
  let tail = '';
  if (complete) {
    const by = {};
    for (let t = 0; t < N; t++) (by[LABEL[recordCode(state.wins[t], state.losses[t])]] ||= []).push(teamName(t));
    tail = `<div class="records"><b>Final records:</b> ${['3-0', '3-1', '3-2', '2-3', '1-3', '0-3']
      .map((r) => `${r} ${esc((by[r] || []).join(', '))}`).join(' · ')}</div>`;
  } else if (rounds.length > 1 || rounds[0].matches.some((m) => m.res)) {
    tail = '<p class="muted small">Later rounds appear once every result of the round above is known.</p>';
  }
  $('#rounds').innerHTML = `<div class="rounds">${html}</div>${tail}`;
  $('#clear-manual').hidden = manualResults().length === 0;
}

function onRoundsClick(e) {
  const pick = e.target.closest('button.pick');
  const undo = e.target.closest('button.undo');
  if (!pick && !undo) return;
  const el = pick || undo;
  const rnd = Number(pick ? el.dataset.round : el.dataset.undoRound);
  const a = Number(el.dataset.a), b = Number(el.dataset.b);
  // Results of later rounds depend on this one: drop them when it changes.
  let manual = manualResults().filter((m) => m.round < rnd || (m.round === rnd && pairKey(m.a, m.b) !== pairKey(a, b)));
  if (pick) manual.push({ round: rnd, a, b, w: Number(el.dataset.w) });
  store.set(manualKey(), manual);
  renderRounds();
}

// ------------------------------------------------------------------ settings
function renderMethodList() {
  const saved = store.get('pickem:methods', null);
  $('#method-list').innerHTML = Object.entries(METHODS).map(([id, m]) => {
    const desc = m.description || stage.methods[id]?.description || '';
    const on = saved ? saved.includes(id) : m.def;
    return `<label><input type="checkbox" name="method" value="${id}" ${on ? 'checked' : ''}>
      <span><b>${esc(m.label)}</b><span class="desc">${esc(desc)}</span></span></label>`;
  }).join('');
  renderOddsExplainer();
  $('#method-defs').innerHTML = Object.entries(METHODS).map(([id, m]) =>
    `<dt>${esc(m.label)}</dt><dd>${esc(m.description || stage.methods[id]?.description || '')}</dd>`).join('');
}

function renderOddsExplainer() {
  const p = stage.methods.model_v1.params;
  const bo3 = (gap) => sigmoid(p.bo3_scale * p.blend_own * p.ln10_400 * gap);
  const ex = [50, 100, 200, 300].map((g) => `${g} points ahead: ${pct(bo3(g), 0)} in a BO3, ${pct(mapFromBo3(bo3(g)), 0)} in a BO1`).join('; ');
  $('#odds-explainer').textContent = `Model v1 gives every team a rating. A match's chance comes from the rating gap (and a little from the VRS points gap). With equal VRS points: ${ex}. `
    + 'BO3: how steeply the chance rises with the rating gap was fitted on 2,023 real LAN best-of-three matches between top-50 teams (the steepness under which their actual '
    + 'winners were most likely); on 1,440 test matches it had never seen, favourites given 55-70% won within about 2 points of that. BO1: there are too few real best-of-ones to fit separately (300), so the BO1 chance is the chance p of '
    + 'winning one map, chosen so that winning two maps before losing two, p × p × (3 − 2p), equals the BO3 chance. On those 300 real BO1s this predicted as well as tuning them directly. '
    + 'A best-of-one is closer to a coin flip: a 75% BO3 favourite is only about a 67% BO1 favourite.';
}

function customRatings() {
  const saved = store.get(customKey(), {});
  return stage.teams.map((t) => (Number.isFinite(saved[t.name]) ? saved[t.name] : t.rating));
}
function renderCustom() {
  const ratings = customRatings();
  $('#custom-table').innerHTML = `<thead><tr><th>Team</th><th class="num">Model v1</th><th class="num">Yours</th></tr></thead><tbody>${
    stage.teams.map((t, i) => `<tr><td>${esc(t.name)}</td><td class="num">${t.rating.toFixed(0)}</td>
      <td class="num ${Math.round(ratings[i]) !== Math.round(t.rating) ? 'changed' : ''}"><input type="number" step="10" data-team="${esc(t.name)}" value="${Math.round(ratings[i])}"></td></tr>`).join('')}</tbody>`;
  const p = stage.methods.model_v1.params;
  const q = sigmoid(p.bo3_scale * p.blend_own * p.ln10_400 * 100);
  $('#custom-hint').textContent = `+100 rating points moves a BO3 between otherwise equal teams from 50% to ${pct(q, 0)}.`;
}
function onCustomChange(e) {
  const input = e.target.closest('input[data-team]');
  if (!input) return;
  const saved = store.get(customKey(), {});
  const v = Number(input.value);
  if (Number.isFinite(v)) saved[input.dataset.team] = v;
  store.set(customKey(), saved);
  const cb = document.querySelector('input[name=method][value=custom]');
  if (cb && !cb.checked) { cb.checked = true; saveMethods(); }
  renderCustom();
}
function saveMethods() {
  store.set('pickem:methods', [...document.querySelectorAll('input[name=method]:checked')].map((x) => x.value));
}

function matricesFor(id) {
  if (id === 'model_v1' || id === 'baseline') {
    const m = stage.methods[id];
    return { p1: toFlat(m.p_bo1), p3: toFlat(m.p_bo3) };
  }
  if (id === 'coinflip') return coinFlipMatrices();
  return modelMatrices(customRatings(), stage.teams.map((t) => t.vrs_points), stage.methods.model_v1.params,
    stage.teams.map((t) => t.vol || 0));
}

// ------------------------------------------------------------------ run
function run() {
  const ids = [...document.querySelectorAll('input[name=method]:checked')].map((x) => x.value);
  if (!ids.length) { $('#progress-text').textContent = 'Pick at least one method.'; return; }
  const { known, complete } = replay();
  if (complete) { $('#progress-text').textContent = 'This stage is finished: every result is known.'; return; }
  const methods = ids.map((id) => ({ id, label: METHODS[id].label, ...matricesFor(id) }));
  const settings = {
    searchSims: Number($('#search-sims').value), tol: Number($('#tol').value), maxSims: Number($('#max-sims').value),
    seed: Number($('#seed').value) || 0, threshold: Math.min(10, Math.max(1, Number($('#threshold').value) || 5)),
    advanceIncludesPerfect: $('#adv-incl').checked, allBo3: stage.format === 'all_bo3', fixed: known,
  };
  store.set('pickem:settings:v2', { searchSims: settings.searchSims, tol: settings.tol, maxSims: settings.maxSims, seed: settings.seed });
  if (worker) worker.terminate();
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  $('#run').disabled = true;
  const t0 = performance.now();
  worker.onmessage = (e) => {
    const msg = e.data;
    if (msg.type === 'progress') {
      $('#progress-bar').style.width = `${Math.round(100 * msg.frac)}%`;
      $('#progress-text').textContent = msg.text;
    } else if (msg.type === 'result') {
      $('#run').disabled = false;
      $('#progress-bar').style.width = '100%';
      const used = methods.map(({ id, label }) => `${label} ${msg.per[id].convergence.n.toLocaleString()}`).join(', ');
      $('#progress-text').textContent = `Done in ${((performance.now() - t0) / 1000).toFixed(1)} s. Fresh simulated stages used: ${used}${known.length ? ` · ${known.length} known results fixed` : ''}.`;
      result = { ...msg, methods, settings };
      renderOutput();
    } else if (msg.type === 'error') {
      $('#run').disabled = false;
      $('#progress-text').textContent = `Error: ${msg.message}`;
    }
  };
  worker.postMessage({ methods: methods.map(({ id, label, p1, p3 }) => ({ id, label, p1, p3 })), settings });
}

// ------------------------------------------------------------------ output
const chips = (ids) => `<div class="chips">${ids.map((i) => `<span class="chip">${esc(teamName(i))}</span>`).join('')}</div>`;
function ballotBlock(b) {
  return `<div class="slot"><span class="lab">3-0</span>${chips(b.perfect)}</div>
    <div class="slot"><span class="lab">Advance</span>${chips(b.advance)}</div>
    <div class="slot"><span class="lab">0-3</span>${chips(b.winless)}</div>`;
}
const sameBallot = (x, y) => JSON.stringify(x) === JSON.stringify(y);

function uniqueBallots() {
  const rows = [];
  for (const c of result.cross) {
    const label = `${METHODS[c.method].label} · ${OBJ_LABEL[c.objective]}`;
    const row = rows.find((r) => r.key === c.key);
    if (row) row.labels.push(label); else rows.push({ key: c.key, ballot: c.ballot, labels: [label], under: c.under, owners: [c.method] });
    if (row) row.owners.push(c.method);
  }
  return rows;
}

function renderOutput() {
  $('#output').hidden = false;
  const T = result.settings.threshold;
  // Best ballots per method
  $('#ballots').innerHTML = result.methods.map(({ id }) => {
    const r = result.per[id];
    const alt = sameBallot(r.bestP.ballot, r.bestE.ballot)
      ? '<div class="alt">The same ballot also has the most expected correct picks.</div>'
      : `<div class="alt"><b>Most expected correct picks</b> (${r.bestE.expected.toFixed(2)}; chance of ${T}+ ${pct(r.bestE.p)}):<br>
         3-0 ${esc(r.bestE.ballot.perfect.map(teamName).join(', '))} · advance ${esc(r.bestE.ballot.advance.map(teamName).join(', '))} · 0-3 ${esc(r.bestE.ballot.winless.map(teamName).join(', '))}</div>`;
    const c = r.convergence;
    const others = c.maxEdge <= 0
      ? 'every other shortlisted ballot is worse'
      : `no other shortlisted ballot is more than ${(100 * c.maxEdge).toFixed(2)} points better`;
    const conv = c.converged
      ? `Settled after ${c.n.toLocaleString()} fresh simulated stages: the chance is known to ± ${(100 * c.margin).toFixed(2)} points, and ${others} (95% confidence).`
      : `Stopped at the maximum, ${c.n.toLocaleString()} fresh simulated stages: the chance is known to ± ${(100 * c.margin).toFixed(2)} points, but ${c.rival ? `another ballot (3-0 ${esc(c.rival.ballot.perfect.map(teamName).join(', '))}; 0-3 ${esc(c.rival.ballot.winless.map(teamName).join(', '))}) could still be up to ${(100 * c.maxEdge).toFixed(2)} points better: treat the two as a tie` : 'it is not settled'}.`;
    return `<div class="ballot"><h3>${esc(METHODS[id].label)}</h3><div class="obj">Best chance of ${T}+ correct</div>${ballotBlock(r.bestP.ballot)}
      <div class="stats"><div class="stat"><div class="v">${pct(r.bestP.p)}</div><div class="l">chance of ${T}+ correct</div></div>
      <div class="stat"><div class="v">${r.bestP.expected.toFixed(2)}</div><div class="l">expected correct</div></div></div>
      <p class="muted small">${conv}</p>${alt}</div>`;
  }).join('');

  // Cross grading
  const rows = uniqueBallots();
  const cols = result.methods.map((m) => m.id);
  const bestIn = Object.fromEntries(cols.map((c) => [c, Math.max(...rows.map((r) => r.under[c].p))]));
  // The coin flip is a reference, not a forecast: leave it out of the average when real methods are present.
  const avgCols = cols.filter((c) => c !== 'coinflip').length ? cols.filter((c) => c !== 'coinflip') : cols;
  const avgLabel = avgCols.length < cols.length ? 'Average (without coin flip)' : 'Average';
  $('#cross').innerHTML = `<thead><tr><th>Ballot (picked by)</th>${cols.map((c) => `<th class="num">${esc(METHODS[c].label)}</th>`).join('')}
    <th class="num">${avgLabel}</th></tr></thead><tbody>${rows.map((r) => {
    const avg = avgCols.reduce((s, c) => s + r.under[c].p, 0) / avgCols.length;
    return `<tr><td>${r.labels.map(esc).join('<br>')}<div class="muted small">3-0 ${esc(r.ballot.perfect.map(teamName).join(', '))} · 0-3 ${esc(r.ballot.winless.map(teamName).join(', '))}</div></td>${
      cols.map((c) => `<td class="num ${r.owners.includes(c) ? 'own' : ''} ${r.under[c].p >= bestIn[c] - 1e-12 ? 'best' : ''}">${pct(r.under[c].p)}<div class="muted small">${r.under[c].expected.toFixed(2)} exp.</div></td>`).join('')}
      <td class="num">${pct(avg)}</td></tr>`;
  }).join('')}</tbody>`;

  $('#cross-note').textContent = `Graded on the first ${result.crossN.toLocaleString()} fresh simulated stages of each method, so a cell can differ slightly from the cards above, which use all of that method's simulations.`;
  // Where each method puts every team (its best-chance ballot)
  const slotOf = (b, t) => (b.perfect.includes(t) ? '3-0' : b.advance.includes(t) ? 'adv' : b.winless.includes(t) ? '0-3' : '');
  $('#agreement').innerHTML = `<thead><tr><th>Team</th>${cols.map((c) => `<th>${esc(METHODS[c].label)}</th>`).join('')}</tr></thead><tbody>${
    stage.teams.map((t, i) => {
      const slots = cols.map((c) => slotOf(result.per[c].bestP.ballot, i));
      const agree = slots.every((s) => s === slots[0]) && slots[0] !== '';
      return `<tr class="${agree ? 'hl' : ''}"><td>${esc(t.name)}</td>${slots.map((s) => `<td>${s}</td>`).join('')}</tr>`;
    }).join('')}</tbody>`;

  // Team chances
  const sel = $('#prob-method');
  sel.innerHTML = cols.map((c) => `<option value="${c}">${esc(METHODS[c].label)}</option>`).join('');
  renderProbs();
  const dsel = $('#dist-ballot');
  dsel.innerHTML = rows.map((r, i) => `<option value="${i}">${esc(r.labels[0])}${r.labels.length > 1 ? ' (+)' : ''}</option>`).join('');
  renderDist();
}

function renderProbs() {
  const id = $('#prob-method').value;
  const probs = result.per[id].probs;
  const cell = (p) => `<td class="num" style="background: rgba(var(--shade), ${Math.min(0.55, p * 1.1).toFixed(3)})">${pct(p)}</td>`;
  $('#probs').innerHTML = `<thead><tr><th class="num">Seed</th><th>Team</th>${['3-0', '3-1', '3-2', '2-3', '1-3', '0-3'].map((l) => `<th class="num">${l}</th>`).join('')}
    <th class="num">Advance</th></tr></thead><tbody>${stage.teams.map((t, i) => {
    const r = probs[i];
    return `<tr><td class="num">${t.seed}</td><td>${esc(t.name)}</td>${r.map(cell).join('')}${cell(r[0] + r[1] + r[2])}</tr>`;
  }).join('')}</tbody>`;
}

function renderDist() {
  const rows = uniqueBallots();
  const row = rows[Number($('#dist-ballot').value) || 0];
  const cols = result.methods.map((m) => m.id);
  const id = cols.includes(row.owners[0]) ? row.owners[0] : cols[0];
  const owner = result.per[id];
  const graded = [owner.bestP, owner.bestE].find((x) => sameBallot(x.ballot, row.ballot)) || owner.bestP;
  const dist = graded.dist, T = result.settings.threshold;
  const W = 640, H = 230, L = 40, B = 30, top = 18, bw = (W - L - 10) / 11;
  const max = Math.max(0.05, ...dist);
  const y = (v) => top + (H - top - B) * (1 - v / max);
  let bars = '';
  dist.forEach((p, k) => {
    const x = L + k * bw + bw * 0.18, w = bw * 0.64;
    bars += `<rect x="${x.toFixed(1)}" y="${y(p).toFixed(1)}" width="${w.toFixed(1)}" height="${(H - B - y(p)).toFixed(1)}" rx="3"
      fill="${k >= T ? 'var(--accent)' : 'var(--line)'}"></rect>`;
    if (p >= 0.005) bars += `<text class="v" x="${(x + w / 2).toFixed(1)}" y="${(y(p) - 5).toFixed(1)}" text-anchor="middle">${pct(p, 0)}</text>`;
    bars += `<text x="${(x + w / 2).toFixed(1)}" y="${H - B + 16}" text-anchor="middle">${k}</text>`;
  });
  const pass = dist.slice(T).reduce((s, p) => s + p, 0);
  $('#dist').innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px" role="img" aria-label="Chance of each number of correct picks">
    <line x1="${L}" x2="${W - 10}" y1="${H - B}" y2="${H - B}" stroke="var(--line)"></line>${bars}</svg>
    <p class="muted small">Under ${esc(METHODS[id].label)}'s simulations: ${T} or more correct (blue) in ${pct(pass)} of simulated stages;
    ${graded.expected.toFixed(2)} correct on average. Number of correct picks on the axis.</p>`;
}

// ------------------------------------------------------------------ init
async function loadStage(id) {
  const entry = manifest.stages.find((s) => s.id === id);
  stage = await fetchJSON(`data/${entry.file}`);
  result = null;
  $('#output').hidden = true;
  $('#progress-bar').style.width = '0';
  $('#progress-text').textContent = '';
  renderStage();
  renderRounds();
  renderMethodList();
  renderCustom();
  $('#threshold').value = stage.rules.threshold;
}

async function init() {
  try {
    manifest = await fetchJSON('data/manifest.json');
  } catch (err) {
    $('#load-error').hidden = false;
    $('#load-error').textContent = `Couldn't load the stage data (${err.message}). Open the site through a web server, e.g. "python -m http.server -d site".`;
    return;
  }
  $('#generated').textContent = `Data exported ${manifest.generated_at}`;
  const sel = $('#stage-select');
  sel.innerHTML = manifest.stages.map((s) => `<option value="${esc(s.id)}">${esc(s.label)}${s.finished ? ' (finished)' : ''}</option>`).join('');
  const wanted = new URLSearchParams(location.search).get('stage') || store.get('pickem:stage', manifest.current);
  sel.value = manifest.stages.some((s) => s.id === wanted) ? wanted : manifest.current;
  sel.onchange = () => { store.set('pickem:stage', sel.value); loadStage(sel.value); };
  const st = store.get('pickem:settings:v2', null);
  if (st) {
    for (const [id, v] of [['#search-sims', st.searchSims], ['#tol', st.tol], ['#max-sims', st.maxSims], ['#seed', st.seed]]) {
      if (v !== undefined && [...($(id).options || [])].some((o) => o.value === String(v))) $(id).value = String(v);
      else if (id === '#seed' && v !== undefined) $(id).value = String(v);
    }
  }
  $('#rounds').addEventListener('click', onRoundsClick);
  $('#clear-manual').onclick = () => { store.del(manualKey()); renderRounds(); };
  $('#method-list').addEventListener('change', saveMethods);
  $('#custom-table').addEventListener('change', onCustomChange);
  $('#custom-reset').onclick = () => { store.del(customKey()); renderCustom(); };
  $('#run').onclick = run;
  $('#prob-method').onchange = renderProbs;
  $('#dist-ballot').onchange = renderDist;
  await loadStage(sel.value);
}

init();
