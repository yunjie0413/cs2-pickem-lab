"""Re-create data/processed/model_v1.json for the settled factor set, without the factor search.

Step 7a's backward elimination (scripts/fit_model_v1.py) settled on "no extra
factors". That search needs the HLTV files, which stay on the user's PC, and
takes a long time. This script repeats only the last part of fit_model_v1.py
for a given factor set: tune on the training period, re-tune on training +
validation, fit the blend with VRS points, save model_v1.json. With no
factors, the only free settings are the update size k and the new-team
boost k_new, and the HLTV files make no difference (LAN weighting and player
ratings are both off), so the result should equal the PC's model
(journal Step 7a: k = 32, k_new = 16, blend own 0.581 / VRS 0.093).

Usage:
    python scripts/fit_final_only.py                  (no extra factors: the settled Model v1)
    python scripts/fit_final_only.py --keep region    (keep some factors switched on)
"""
from __future__ import annotations

import argparse
import json
import math
import sys
import time
from dataclasses import asdict
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import fit_model_v1 as f  # noqa: E402
from pickem.evaluate import PointsHistory  # noqa: E402
from pickem.history import load_history  # noqa: E402
from pickem.model_v1 import Params, fit_logistic  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--keep", nargs="*", default=[], choices=list(f.FACTOR_PARAMS),
                    help="factors to keep switched on (default: none, as settled in Step 7a)")
    args = ap.parse_args()
    t0 = time.time()
    h = load_history(f.ROOT)
    sc = f.Scorer(h, PointsHistory(f.ROOT / "data/processed/vrs_points.csv"))
    start, frozen = Params(), set()
    for factor, names in f.FACTOR_PARAMS.items():
        if factor not in args.keep:
            start = start.without(factor)
            frozen |= set(names)
    selected, train_loss = f.tune(sc, start, "train", frozen=frozen)
    print(f"tuned on train ({train_loss:.4f}): {f.show(selected)}")
    final, tv_loss = f.tune(sc, selected, "trainval", frozen=frozen)
    z = sc.z(final)
    w = fit_logistic(np.column_stack([z, sc.vfeat])[sc.masks["trainval"]])
    print(f"tuned on train+val ({tv_loss:.4f}): {f.show(final)}")
    print(f"blend weights: own {w[0]:.3f}, VRS {w[1]:.3f}")
    out = f.ROOT / "data/processed/model_v1.json"
    out.write_text(json.dumps({
        "params": {k: (None if v == math.inf else v) for k, v in asdict(final).items()},
        "kept_factors": list(args.keep),
        "blend": {"own": float(w[0]), "vrs": float(w[1])},
        "hltv_links": len(h.links),
        "fitted_on": f"{f.TRAIN_START} to {f.TEST_START} (exclusive), both teams VRS top {f.TUNE_TOP}",
        "how": "scripts/fit_final_only.py (final tuning only; factor set from Step 7a)",
    }, indent=2), encoding="utf-8")
    print(f"saved {out.relative_to(f.ROOT)}  ({sc.runs} engine runs, {time.time() - t0:.0f}s)")


if __name__ == "__main__":
    main()
