# 0008: A static website that compares methods in the browser

Date: 2026-12-01. Status: accepted (built at the user's request).

## Request
A website that gets the current Major stage and calculates the best picks for
5 correct, with different methods available, and compares them.

## Decision
- **Static site** in `site/` (HTML, CSS, JavaScript modules; no build step),
  deployable to GitHub Pages by `.github/workflows/pages.yml` on pushes to
  `main`. Locally: `python -m http.server -d site`.
- **The browser does the heavy work**: `site/js/engine.js` is a port of
  `pickem/swiss.py`, `simulate.py` and `ballot.py`; it runs in a Web Worker.
  `site/tests/engine.test.mjs` holds it to the Python: both finished
  Singapore stages replay pairing by pairing, the fast ballot search equals
  brute force, and Model v1's numbers match to 0.0002.
- **Stage information comes from the project's data files.**
  `scripts/export_site_data.py` writes `site/data/manifest.json` (stages, and
  which is current) and one file per stage with teams, seeds, results so far,
  and each method's inputs. Model v1's probabilities are computed by the Python
  pipeline (they need the 26,000-match history and, on the PC, the HLTV file).
- **Live updates in the page**: the results view replays the stage by Valve's
  rules; for matches without a result the user can click the winner (saved in
  the browser) and re-run. Known results are fixed in the simulations.
- **Methods**: Model v1; VRS points (Baseline 0); coin flip (a reference: what
  the bracket alone gives); Custom (Model v1's formula with ratings the user
  edits, for news the data can't show). Each gets two ballots: best chance of
  5+, most expected correct picks.
- **Comparison**: every ballot is graded under every method's simulations, so
  a ballot that holds up whichever method is right stands out; plus which slot
  each method gives every team, team chances, and the distribution of correct
  picks.

## Rejected
- **Reading HLTV or Liquipedia from the page.** Browsers block cross-site
  requests to sites that don't allow them; HLTV's terms forbid automated
  access, and Liquipedia limits its API (and blocks scripted fetches). Both are
  also blocked in the cloud session's network. The data files plus manual
  results entry are the reliable route.
- **Running Python in the browser** (e.g. Pyodide): a large download for what
  a 400-line port does.
- **Recomputing Model v1 ratings in the browser**: needs the whole match
  history; the export carries the ratings instead.

## Consequences
- The site's data is as current as the last export: update the event file,
  run the export, push.
- Publishing on GitHub Pages needs the workflow on `main` (the Pages
  environment deploys from the default branch), which means merging
  `rebuild` into `main`. That replaces the old prototype site; the user
  decides when.
- Speed: about 15 microseconds per simulated stage in the browser; the
  default settings compare four methods in 10-30 seconds.
